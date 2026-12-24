//! 把一句句话按声纹归成几个人。只做算术，不碰文件和模型。

use super::{dot, normalize, LineVoice};
use std::collections::BinaryHeap;

/// 两堆话至少像到这个程度，才可能是同一个人
const ALIKE: f32 = 0.5;
/// 话越多声纹越准，要求也跟着提高：两堆都满 `SURE_MS` 时要像到这个程度。
/// 真人会议里，都说了一分钟以上的两个人最像有 0.59，同一个人散开的两堆是 0.73
const SURELY_ALIKE: f32 = 0.7;
const SURE_MS: f32 = 60_000.0;
/// 说得够长的句子才拿来分人；太短的声纹不准，分好之后再看它像谁
const CLEAR_MS: u64 = 2_000;
/// 总共只说了这么点话的，多半是杂音或听岔了，不单独算一个人
const MINOR_MS: f64 = 8_000.0;
/// 同上，短视频按总时长的比例算
const MINOR_SHARE: f64 = 0.1;
/// 最多拿这么多句来分人，再多只会更慢，不会更准
const MAX_CLEAR_LINES: usize = 3_000;
const MAX_PEOPLE: usize = 50;

/// 每句话是第几个人说的，从 0 起，按第一次开口的先后排。
///
/// 不知道有几个人时自己判断；`people` 说了几个就分成几个，除非话太少、分不出那么多。
pub(super) fn group(lines: &[LineVoice], people: Option<usize>) -> Vec<u32> {
    let clear = clear_lines(lines);
    let people = people.map(|count| count.min(MAX_PEOPLE).min(clear.len()));
    if clear.len() < 2 || people.is_some_and(|count| count < 2) {
        return vec![0; lines.len()];
    }
    let weights: Vec<f64> = clear
        .iter()
        .map(|&line| lines[line].speech_ms as f64)
        .collect();
    let prints: Vec<&[f32]> = clear.iter().map(|&line| &lines[line].print[..]).collect();
    let merges = merge_order(&prints, &weights);
    let piles = match people {
        None => split(&merges, &weights),
        Some(count) => pick(&merges, &weights, count),
    };
    let mut speakers: Vec<Vec<usize>> = piles
        .into_iter()
        .map(|members| members.into_iter().map(|member| clear[member]).collect())
        .collect();
    if people.is_none() {
        speakers = reunite(lines, speakers);
    }
    let voices: Vec<Vec<f32>> = speakers
        .iter()
        .map(|members| average_voice(lines, members))
        .collect();

    let mut of_line: Vec<Option<usize>> = lines
        .iter()
        .map(|line| closest(&line.print, &voices))
        .collect();
    for (speaker, members) in speakers.iter().enumerate() {
        for &line in members {
            of_line[line] = Some(speaker);
        }
    }
    number_by_first_line(&follow_neighbours(lines, &of_line))
}

/// 拿来分人的句子：声音够长的；长句子不多时放宽，保证至少用上一半的说话时间。
fn clear_lines(lines: &[LineVoice]) -> Vec<usize> {
    let mut longest_first: Vec<usize> = (0..lines.len())
        .filter(|&line| !lines[line].print.is_empty())
        .collect();
    longest_first.sort_by_key(|&line| std::cmp::Reverse(lines[line].speech_ms));
    let spoken: u64 = longest_first
        .iter()
        .map(|&line| lines[line].speech_ms)
        .sum();
    let mut used = 0;
    let mut clear: Vec<usize> = longest_first
        .into_iter()
        .take_while(|&line| {
            let wanted = lines[line].speech_ms >= CLEAR_MS || used * 2 < spoken;
            used += lines[line].speech_ms;
            wanted
        })
        .take(MAX_CLEAR_LINES)
        .collect();
    clear.sort_unstable();
    clear
}

struct Merge {
    left: usize,
    right: usize,
    likeness: f32,
}

/// 把最像的两堆并成一堆，一直并到只剩一堆。结果按像的程度从高到低排。
///
/// 每一堆只记平均声纹：两个平均声纹的内积，正好等于两堆之间两两相似度的平均值。
/// 走“最近邻链”，不用存两两相似度的大表，几千句也只要一两秒。
fn merge_order(prints: &[&[f32]], weights: &[f64]) -> Vec<Merge> {
    let mut averages: Vec<Vec<f32>> = prints.iter().map(|print| print.to_vec()).collect();
    let mut sizes = weights.to_vec();
    let mut left: Vec<usize> = (0..prints.len()).collect();
    let mut chain: Vec<usize> = Vec::new();
    let mut merges = Vec::with_capacity(prints.len());
    while left.len() > 1 {
        let current = *chain.last().unwrap_or(&left[0]);
        if chain.is_empty() {
            chain.push(current);
        }
        let previous = chain.len().checked_sub(2).map(|at| chain[at]);
        // 一样像的时候认链上的前一个，保证能停下来
        let mut nearest = previous;
        let mut likeness = previous.map_or(f32::NEG_INFINITY, |other| {
            dot(&averages[current], &averages[other])
        });
        for &other in &left {
            if other == current {
                continue;
            }
            let value = dot(&averages[current], &averages[other]);
            if value > likeness {
                (nearest, likeness) = (Some(other), value);
            }
        }
        let Some(nearest) = nearest else { break };
        if Some(nearest) != previous {
            chain.push(nearest);
            continue;
        }
        let total = sizes[current] + sizes[nearest];
        let joined = averages[current]
            .iter()
            .zip(&averages[nearest])
            .map(|(a, b)| {
                ((*a as f64 * sizes[current] + *b as f64 * sizes[nearest]) / total) as f32
            })
            .collect();
        averages[current] = joined;
        averages[nearest] = Vec::new();
        sizes[current] = total;
        left.retain(|&other| other != nearest);
        chain.truncate(chain.len() - 2);
        chain.retain(|&other| other != nearest);
        merges.push(Merge {
            left: current,
            right: nearest,
            likeness,
        });
    }
    merges.sort_by(|a, b| b.likeness.total_cmp(&a.likeness));
    merges
}

/// 一直并到不再相像为止，返回每一小堆各有哪几句。只说了一点点的不要。
fn split(merges: &[Merge], weights: &[f64]) -> Vec<Vec<usize>> {
    let mut piles = Piles::new(weights.len());
    for merge in merges {
        if merge.likeness >= ALIKE {
            piles.join(merge.left, merge.right);
        }
    }
    let mut members: Vec<Vec<usize>> = vec![Vec::new(); weights.len()];
    for item in 0..weights.len() {
        members[piles.root(item)].push(item);
    }
    members.retain(|items| !items.is_empty());
    let size = |items: &[usize]| -> f64 { items.iter().map(|&item| weights[item]).sum() };
    members.sort_by(|a, b| size(b).total_cmp(&size(a)));
    let minor = MINOR_MS.min(weights.iter().sum::<f64>() * MINOR_SHARE);
    // 每一堆都很小时，至少留下最大的那个
    let major = members
        .iter()
        .take_while(|items| size(items) >= minor)
        .count();
    members.truncate(major.max(1));
    members
}

/// 听起来是同一个人说的一小堆话。
struct Part {
    members: Vec<usize>,
    voice: Vec<f32>,
    /// 和别的堆要像到这个程度才能并
    needed: f32,
}

/// 同一个人被抢话、离话筒忽远忽近时，他的话会散成几小堆。
/// 求过平均的声纹比单句的准，所以拿它再比一遍：最像的先并，直到剩下的都不像同一个人。
fn reunite(lines: &[LineVoice], piles: Vec<Vec<usize>>) -> Vec<Vec<usize>> {
    let mut coming = piles;
    // 并走了的是 `None`
    let mut parts: Vec<Option<Part>> = Vec::new();
    let mut alike = BinaryHeap::new();
    loop {
        for members in coming.drain(..) {
            let spoken: u64 = members.iter().map(|&line| lines[line].speech_ms).sum();
            let sureness = (spoken as f32 / SURE_MS).min(1.0);
            let part = Part {
                voice: average_voice(lines, &members),
                needed: ALIKE + (SURELY_ALIKE - ALIKE) * sureness,
                members,
            };
            for (at, other) in parts.iter().enumerate() {
                let Some(other) = other else { continue };
                // 话少的那堆没那么准，照它的要求来
                let spare = dot(&part.voice, &other.voice) - part.needed.min(other.needed);
                if spare >= 0.0 {
                    // 小数排不了先后，换成整数
                    alike.push(((spare * 1e6) as u32, at, parts.len()));
                }
            }
            parts.push(Some(part));
        }
        let Some((_, a, b)) = alike.pop() else { break };
        if parts[a].is_some() && parts[b].is_some() {
            let both = [a, b].into_iter().filter_map(|at| parts[at].take());
            coming.push(both.flat_map(|part| part.members).collect());
        }
    }
    let left = parts.into_iter().flatten();
    left.map(|part| part.members).collect()
}

/// 哪些话已经并在一起了。
struct Piles(Vec<usize>);

impl Piles {
    fn new(count: usize) -> Self {
        Self((0..count).collect())
    }

    fn root(&mut self, mut item: usize) -> usize {
        while self.0[item] != item {
            self.0[item] = self.0[self.0[item]];
            item = self.0[item];
        }
        item
    }

    fn join(&mut self, left: usize, right: usize) {
        let (left, right) = (self.root(left), self.root(right));
        self.0[right] = left;
    }
}

/// 合并过程中出现过的一堆话。
struct Pile {
    size: f64,
    /// 当成一个人时，能说明其中多少毫秒的声音：越长、彼此越像就越多
    explained: f64,
    parts: Option<(usize, usize)>,
    /// 从这一堆里挑出 n 个人时最多能说明多少，以及其中几个来自左半边
    best: Vec<(f64, usize)>,
}

/// 整堆当成一个人，不再往下分
const WHOLE: usize = usize::MAX;

/// 说好了有 `count` 个人：从出现过的堆里挑出互不重叠的这么多堆，合起来最能说明听到的声音。
///
/// 这样两个声音很像、话又多的人会被分开，话少但声音不同的人也认得出来，
/// 而不会为了凑数把一个人拆成两半。没挑上的零碎不算人，之后再看它像谁。
fn pick(merges: &[Merge], weights: &[f64], count: usize) -> Vec<Vec<usize>> {
    let mut piles: Vec<Pile> = weights
        .iter()
        .map(|&size| Pile {
            size,
            explained: size,
            parts: None,
            best: vec![(0.0, 0), (size, WHOLE)],
        })
        .collect();
    let mut joined = Piles::new(weights.len());
    let mut pile_of: Vec<usize> = (0..weights.len()).collect();
    for merge in merges {
        let (left, right) = (joined.root(merge.left), joined.root(merge.right));
        let parts = (pile_of[left], pile_of[right]);
        let (a, b) = (&piles[parts.0], &piles[parts.1]);
        let size = a.size + b.size;
        // 等于整堆平均声纹长度的平方乘以时长
        let explained = (a.size * a.explained
            + b.size * b.explained
            + 2.0 * a.size * b.size * merge.likeness as f64)
            / size;
        let most = count.min(a.best.len() + b.best.len() - 2);
        let mut best = vec![(f64::NEG_INFINITY, 0); most + 1];
        for (from_left, (x, _)) in a.best.iter().enumerate() {
            for (from_right, (y, _)) in b.best.iter().enumerate() {
                if let Some(slot) = best.get_mut(from_left + from_right) {
                    if x + y > slot.0 {
                        *slot = (x + y, from_left);
                    }
                }
            }
        }
        if explained >= best[1].0 {
            best[1] = (explained, WHOLE);
        }
        joined.join(left, right);
        pile_of[left] = piles.len();
        piles.push(Pile {
            size,
            explained,
            parts: Some(parts),
            best,
        });
    }

    let mut people = Vec::new();
    let mut left = vec![(piles.len() - 1, count)];
    while let Some((pile, count)) = left.pop() {
        match (piles[pile].best[count].1, piles[pile].parts) {
            _ if count == 0 => {}
            (from_left, Some((a, b))) if from_left != WHOLE => {
                left.extend([(b, count - from_left), (a, from_left)]);
            }
            _ => people.push(lines_of(&piles, pile)),
        }
    }
    people
}

fn lines_of(piles: &[Pile], pile: usize) -> Vec<usize> {
    let mut lines = Vec::new();
    let mut left = vec![pile];
    while let Some(pile) = left.pop() {
        match piles[pile].parts {
            Some((a, b)) => left.extend([a, b]),
            None => lines.push(pile),
        }
    }
    lines
}

/// 一个人的声音：把他说的话按长短加权平均。
fn average_voice(lines: &[LineVoice], members: &[usize]) -> Vec<f32> {
    let mut voice = vec![0.0; members.first().map_or(0, |&line| lines[line].print.len())];
    for &line in members {
        for (sum, value) in voice.iter_mut().zip(&lines[line].print) {
            *sum += value * lines[line].speech_ms as f32;
        }
    }
    normalize(&mut voice);
    voice
}

fn closest(print: &[f32], voices: &[Vec<f32>]) -> Option<usize> {
    if print.is_empty() {
        return None;
    }
    voices
        .iter()
        .map(|voice| dot(print, voice))
        .enumerate()
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(speaker, _)| speaker)
}

/// 听不出声纹的句子，跟着离它最近的那句。
fn follow_neighbours(lines: &[LineVoice], of_line: &[Option<usize>]) -> Vec<usize> {
    let known: Vec<(usize, usize)> = of_line
        .iter()
        .enumerate()
        .filter_map(|(line, speaker)| Some((line, (*speaker)?)))
        .collect();
    of_line
        .iter()
        .enumerate()
        .map(|(line, speaker)| {
            speaker.unwrap_or_else(|| {
                let after = known.partition_point(|&(other, _)| other < line);
                let distance = |&(other, _): &(usize, usize)| {
                    if other < line {
                        lines[line].start_ms.saturating_sub(lines[other].end_ms)
                    } else {
                        lines[other].start_ms.saturating_sub(lines[line].end_ms)
                    }
                };
                known[after.saturating_sub(1)..known.len().min(after + 1)]
                    .iter()
                    .min_by_key(|neighbour| distance(neighbour))
                    .map_or(0, |&(_, speaker)| speaker)
            })
        })
        .collect()
}

/// 编号按第一次开口的先后来，看字幕时从上往下就是 1、2、3。
fn number_by_first_line(of_line: &[usize]) -> Vec<u32> {
    let mut order: Vec<usize> = Vec::new();
    of_line
        .iter()
        .map(|speaker| {
            let seat = order.iter().position(|seen| seen == speaker);
            seat.unwrap_or_else(|| {
                order.push(*speaker);
                order.len() - 1
            }) as u32
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 可重复的伪随机数，免得测试时好时坏
    struct Noise(u64);

    impl Noise {
        fn next(&mut self) -> f32 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 40) as f32 / (1_u64 << 24) as f32 * 2.0 - 1.0
        }

        fn voice(&mut self) -> Vec<f32> {
            let mut voice: Vec<f32> = (0..192).map(|_| self.next()).collect();
            normalize(&mut voice);
            voice
        }

        /// 某个人说的一句话：越短，声纹越飘
        fn line(&mut self, voice: &[f32], start_ms: u64, speech_ms: u64) -> LineVoice {
            let wobble = (1_200.0 / speech_ms as f32).sqrt() * 1.1;
            let drift = self.voice();
            let mut print: Vec<f32> = voice
                .iter()
                .zip(&drift)
                .map(|(own, noise)| own + noise * wobble)
                .collect();
            normalize(&mut print);
            LineVoice {
                start_ms,
                end_ms: start_ms + speech_ms,
                speech_ms,
                print,
                pitches: Vec::new(),
            }
        }
    }

    /// 按 `turns` 的顺序轮流说话，返回听到的句子
    fn talk(noise: &mut Noise, voices: &[Vec<f32>], turns: &[(usize, u64)]) -> Vec<LineVoice> {
        let mut now = 0;
        turns
            .iter()
            .map(|&(speaker, speech_ms)| {
                let line = noise.line(&voices[speaker], now, speech_ms);
                now += speech_ms + 300;
                line
            })
            .collect()
    }

    fn cast(count: usize) -> (Noise, Vec<Vec<f32>>) {
        let mut noise = Noise(0x9e37_79b9_7f4a_7c15);
        let voices = (0..count).map(|_| noise.voice()).collect();
        (noise, voices)
    }

    #[test]
    fn counts_the_people_and_numbers_them_by_first_line() {
        let (mut noise, voices) = cast(3);
        let turns: Vec<(usize, u64)> = (0..60)
            .map(|turn| ([2, 0, 0, 1, 2, 1][turn % 6], 1_500 + turn as u64 % 7 * 500))
            .collect();
        let lines = talk(&mut noise, &voices, &turns);

        let found = group(&lines, None);
        // 第一个开口的是 2 号，编号就从他开始
        let expected: Vec<u32> = turns
            .iter()
            .map(|(speaker, _)| [1, 2, 0][*speaker])
            .collect();
        assert_eq!(found, expected);
        // 说了是几个人，就算对得上也还是这个结果
        assert_eq!(group(&lines, Some(3)), expected);
    }

    #[test]
    fn follows_the_number_of_people_it_is_told() {
        let (mut noise, voices) = cast(3);
        let turns: Vec<(usize, u64)> = (0..30).map(|turn| (turn % 3, 3_000)).collect();
        let lines = talk(&mut noise, &voices, &turns);
        for people in 1..=5 {
            let found = group(&lines, Some(people));
            assert_eq!(*found.iter().max().unwrap() as usize + 1, people);
        }
        // 要的人数比话还多，有多少句就最多分多少个
        assert_eq!(*group(&lines[..2], Some(9)).iter().max().unwrap(), 1);
        assert_eq!(group(&lines, Some(0)), vec![0; 30]);
    }

    #[test]
    fn a_changed_voice_is_the_same_person_but_a_similar_one_is_not() {
        let (mut noise, mut voices) = cast(3);
        let mut resemble = |other: usize, likeness: f32| {
            let rest = (1.0 - likeness * likeness).sqrt();
            voices[other] = voices[0]
                .iter()
                .zip(&voices[other])
                .map(|(first, own)| likeness * first + rest * own)
                .collect();
            normalize(&mut voices[other]);
        };
        // 0 号最后离话筒远了，听起来成了 1 号；2 号是另一个人，声音和他有几分像，两人都说了很多话
        resemble(1, 0.75);
        resemble(2, 0.65);
        let turns: Vec<(usize, u64)> = (0..120)
            .map(|turn| match turn % 2 {
                0 => (usize::from(turn >= 90), 2_000),
                _ => (2, 2_000),
            })
            .collect();
        let found = group(&talk(&mut noise, &voices, &turns), None);
        for (line, speaker) in found.iter().enumerate() {
            assert_eq!(*speaker as usize, line % 2);
        }
    }

    #[test]
    fn a_stray_sound_is_not_another_person() {
        let (mut noise, voices) = cast(3);
        let mut turns: Vec<(usize, u64)> = (0..40).map(|turn| (turn % 2, 4_000)).collect();
        turns[11] = (2, 2_500);
        let lines = talk(&mut noise, &voices, &turns);
        let found = group(&lines, None);
        assert_eq!(*found.iter().max().unwrap(), 1);
        for (line, (speaker, _)) in turns.iter().enumerate().filter(|(line, _)| *line != 11) {
            assert_eq!(found[line] as usize, *speaker);
        }
        // 明说有三个人时，话少的那个也要认出来，另外两个人还是原样
        let expected: Vec<u32> = turns.iter().map(|(speaker, _)| *speaker as u32).collect();
        assert_eq!(group(&lines, Some(3)), expected);
    }

    #[test]
    fn being_told_the_number_separates_similar_voices_before_stray_sounds() {
        let (mut noise, mut voices) = cast(5);
        // 1 号和 2 号的声音很像，自己判断时会当成一个人；3、4 号只是两声杂音
        voices[2] = voices[1]
            .iter()
            .zip(&voices[2])
            .map(|(own, other)| 0.8 * own + 0.6 * other)
            .collect();
        normalize(&mut voices[2]);
        let mut turns: Vec<(usize, u64)> = (0..60).map(|turn| (turn % 3, 3_000)).collect();
        turns.insert(20, (3, 2_500));
        turns.insert(40, (4, 2_500));
        let lines = talk(&mut noise, &voices, &turns);
        let numbers = |people| {
            let found = group(&lines, people);
            turns
                .iter()
                .zip(found)
                .filter(|((speaker, _), _)| *speaker < 3)
                .map(|((speaker, _), number)| (*speaker as u32, number))
                .collect::<std::collections::BTreeSet<_>>()
        };
        assert_eq!(numbers(None), [(0, 0), (1, 1), (2, 1)].into());
        assert_eq!(numbers(Some(3)), [(0, 0), (1, 1), (2, 2)].into());
    }

    #[test]
    fn lines_too_short_to_tell_go_with_the_closest_one() {
        let (mut noise, voices) = cast(2);
        let mut lines = talk(
            &mut noise,
            &voices,
            &[(0, 4_000), (0, 4_000), (1, 4_000), (1, 4_000)],
        );
        let quiet = |start_ms, end_ms| LineVoice {
            start_ms,
            end_ms,
            ..LineVoice::default()
        };
        // 4 秒说完，下一句 4.3 秒开始：这句挨着前面，那句挨着后面
        lines.insert(1, quiet(4_010, 4_100));
        lines.insert(3, quiet(8_500, 8_590));
        lines.push(quiet(99_000, 99_500));
        assert_eq!(group(&lines, None), [0, 0, 0, 1, 1, 1, 1]);
        // 一句都听不出来，就当是一个人
        assert_eq!(group(&[quiet(0, 10), quiet(20, 30)], None), [0, 0]);
        assert!(group(&[], Some(2)).is_empty());
    }

    #[test]
    fn short_lines_are_enough_when_nobody_talks_for_long() {
        let (mut noise, voices) = cast(2);
        let turns: Vec<(usize, u64)> = (0..50).map(|turn| (turn / 5 % 2, 1_200)).collect();
        let lines = talk(&mut noise, &voices, &turns);
        let expected: Vec<u32> = turns.iter().map(|(speaker, _)| *speaker as u32).collect();
        assert_eq!(group(&lines, Some(2)), expected);
    }

    #[test]
    fn merging_matches_the_plain_definition_of_average_likeness() {
        let mut noise = Noise(42);
        let voices: Vec<Vec<f32>> = (0..3).map(|_| noise.voice()).collect();
        let lines: Vec<LineVoice> = (0..24)
            .map(|line| noise.line(&voices[line % 3], 0, 1_000 + line as u64 * 137))
            .collect();
        let prints: Vec<&[f32]> = lines.iter().map(|line| &line.print[..]).collect();
        let weights: Vec<f64> = lines.iter().map(|line| line.speech_ms as f64).collect();

        // 笨办法：每次都把所有两两相似度重新平均一遍，挑最像的并
        let mut piles: Vec<Vec<usize>> = (0..lines.len()).map(|line| vec![line]).collect();
        let mut plain = Vec::new();
        while piles.len() > 1 {
            let mut best = (f64::NEG_INFINITY, 0, 0);
            for a in 0..piles.len() {
                for b in a + 1..piles.len() {
                    let (mut sum, mut total) = (0.0, 0.0);
                    for &x in &piles[a] {
                        for &y in &piles[b] {
                            let weight = weights[x] * weights[y];
                            sum += weight * dot(prints[x], prints[y]) as f64;
                            total += weight;
                        }
                    }
                    if sum / total > best.0 {
                        best = (sum / total, a, b);
                    }
                }
            }
            plain.push(best.0);
            let joined = piles.remove(best.2);
            piles[best.1].extend(joined);
        }

        let merges = merge_order(&prints, &weights);
        assert_eq!(merges.len(), plain.len());
        for (merge, expected) in merges.iter().zip(&plain) {
            assert!((merge.likeness as f64 - expected).abs() < 1e-4);
        }
    }

    #[test]
    fn a_long_talk_with_many_people_is_still_told_apart() {
        let (mut noise, voices) = cast(6);
        let turns: Vec<(usize, u64)> = (0..600).map(|turn| (turn * 7 % 6, 2_500)).collect();
        let lines = talk(&mut noise, &voices, &turns);
        for people in [None, Some(6)] {
            let found = group(&lines, people);
            for (line, speaker) in found.iter().enumerate() {
                assert_eq!(*speaker as usize, line % 6);
            }
        }
    }
}
