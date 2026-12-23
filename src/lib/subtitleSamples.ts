/** 监视器里的示例字幕：用目标语言本身写，切换语言时一眼就能看出字形和长度。 */
const TRANSLATION_SAMPLES: Record<string, string> = {
  zh: "译文会显示在这里",
  en: "The translation appears here",
  ja: "翻訳はここに表示されます",
  ko: "번역이 여기에 표시됩니다",
  yue: "譯文會喺呢度顯示",
  de: "Die Übersetzung erscheint hier",
  fr: "La traduction s’affiche ici",
  es: "La traducción aparece aquí",
  it: "La traduzione appare qui",
  pt: "A tradução aparece aqui",
  ru: "Перевод появится здесь",
  nl: "De vertaling verschijnt hier",
  pl: "Tłumaczenie pojawi się tutaj",
  ar: "تظهر الترجمة هنا",
  hi: "अनुवाद यहाँ दिखाई देगा",
  vi: "Bản dịch sẽ hiển thị ở đây",
  th: "คำแปลจะแสดงที่นี่",
  id: "Terjemahan muncul di sini",
  tr: "Çeviri burada görünür",
  uk: "Переклад з’явиться тут",
  sv: "Översättningen visas här",
};

const ORIGINAL_SAMPLES: Record<string, string> = {
  zh: "原文会显示在这里",
  en: "The original line appears here",
  ja: "原文はここに表示されます",
  ko: "원문이 여기에 표시됩니다",
  yue: "原文會喺呢度顯示",
  de: "Der Originaltext erscheint hier",
  fr: "Le texte original s’affiche ici",
  es: "El texto original aparece aquí",
  it: "Il testo originale appare qui",
  pt: "O texto original aparece aqui",
  ru: "Оригинал появится здесь",
  nl: "De originele tekst verschijnt hier",
  pl: "Oryginał pojawi się tutaj",
  ar: "يظهر النص الأصلي هنا",
  hi: "मूल पाठ यहाँ दिखाई देगा",
  vi: "Lời gốc sẽ hiển thị ở đây",
  th: "ข้อความต้นฉบับจะแสดงที่นี่",
  id: "Teks asli muncul di sini",
  tr: "Özgün metin burada görünür",
  uk: "Оригінал з’явиться тут",
  sv: "Originaltexten visas här",
};

/** 按“只听写 / 仅译文 / 双语顺序”给出要叠在画面上的行，顺序与导出一致。 */
export function sampleSubtitleLines(options: {
  sourceLanguage: string;
  targetLanguage: string;
  translate: boolean;
  mode: "target-only" | "source-and-target" | "target-and-source";
}): string[] {
  const { sourceLanguage, targetLanguage, translate, mode } = options;
  const sourceKey = sourceLanguage === "auto" ? (translate && targetLanguage === "en" ? "zh" : "en") : sourceLanguage;
  const original = ORIGINAL_SAMPLES[sourceKey] ?? ORIGINAL_SAMPLES.en;
  if (!translate) return [original];
  const translated = TRANSLATION_SAMPLES[targetLanguage] ?? TRANSLATION_SAMPLES.en;
  if (mode === "target-only") return [translated];
  return mode === "target-and-source" ? [translated, original] : [original, translated];
}
