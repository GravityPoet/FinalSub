import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { LoaderCircle } from "lucide-react";
import { Page } from "../components/PageToolbar";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { useToast } from "../components/ui/Toast";
import { useI18n } from "../lib/i18n";
import {
  createDubbingSession,
  getDubbingSession,
  listTtsModels,
  listTtsProviders,
  listVoiceProfiles,
  type DubbingSession,
} from "../lib/tauri";
import { DubbingStart } from "./dubbing/DubbingStart";
import { DubbingWorkbench } from "./dubbing/DubbingWorkbench";
import { NO_VOICE, choiceFromConfig, defaultChoice, fitLanguage, pickSource, spokenLanguage, type VoiceCatalog, type VoiceChoice } from "./dubbing/voice";

const LAST_SESSION_KEY = "finalsub:last-dubbing-session";

/** 配音工作台：没有打开的会话时先选字幕，打开后逐句生成、试听、放行或导出。 */
export default function DubbingPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const { showToast } = useToast();
  const active = pathname === "/dubbing";
  const requestedVoiceId = active ? params.get("voice") : null;
  const requestedSessionId = active ? params.get("session") : null;

  const [catalog, setCatalog] = useState<VoiceCatalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [choice, setChoice] = useState<VoiceChoice>(NO_VOICE);
  const [session, setSession] = useState<DubbingSession | null>(null);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(false);
  const [restored, setRestored] = useState(false);
  const busy = useRef(false);
  const asked = useRef(false);
  asked.current = Boolean(requestedSessionId);

  // 每次切回来都重新读一遍：模型和音色可能刚在别的页面装好
  const loadCatalog = useCallback(() => {
    setCatalogError("");
    Promise.all([listTtsModels(), listTtsProviders(), listVoiceProfiles()])
      .then(([models, providers, profiles]) => setCatalog({ models, providers, profiles }))
      .catch((reason) => setCatalogError(String(reason)));
  }, []);
  useEffect(() => { if (active) loadCatalog(); }, [active, loadCatalog]);

  // 生成过程中返回的旧结果不能盖掉后来打开的会话
  const updateSession = useCallback((next: DubbingSession) => setSession((current) => (current?.id === next.id ? next : current)), []);

  const show = useCallback((next: DubbingSession, voices: VoiceCatalog) => {
    setError("");
    setSession(next);
    const config = next.last_config;
    // 新字幕接着用上次的声音，除非它不会说这种语言
    setChoice((current) => (config ? choiceFromConfig(config, voices) : fitLanguage(current, voices, spokenLanguage(next))));
    localStorage.setItem(LAST_SESSION_KEY, next.id);
  }, []);

  // 第一次进来：选好默认声音，接着上次没做完的继续
  useEffect(() => {
    if (!catalog || restored) return;
    setRestored(true);
    setChoice(defaultChoice(catalog));
    const last = localStorage.getItem(LAST_SESSION_KEY);
    if (!last || asked.current) return;
    setOpening(true);
    getDubbingSession(last)
      .then((loaded) => show(loaded, catalog))
      .catch(() => localStorage.removeItem(LAST_SESSION_KEY))
      .finally(() => setOpening(false));
  }, [catalog, restored, show]);

  // 从队列点进来（session）或从“我的音色”点进来（voice）；用完就从地址里去掉，再点一次才会重新生效
  useEffect(() => {
    if (!catalog || !restored || !(requestedSessionId || requestedVoiceId)) return;
    navigate("/dubbing", { replace: true });
    if (requestedVoiceId) setChoice((current) => pickSource(current, `voice:${requestedVoiceId}`, catalog));
    if (!requestedSessionId) return;
    if (busy.current) { showToast("info", t("dubbing.busy")); return; }
    setOpening(true);
    getDubbingSession(requestedSessionId)
      .then((loaded) => show(loaded, catalog))
      .catch((reason) => { setSession(null); setError(String(reason)); })
      .finally(() => setOpening(false));
  }, [catalog, navigate, requestedSessionId, requestedVoiceId, restored, show, showToast, t]);

  const open = (work: Promise<DubbingSession>) => {
    if (!catalog) return;
    setOpening(true);
    work
      .then((loaded) => show(loaded, catalog))
      .catch((reason) => showToast("error", String(reason)))
      .finally(() => setOpening(false));
  };

  const close = () => {
    setSession(null);
    localStorage.removeItem(LAST_SESSION_KEY);
  };

  if (!catalog || (opening && !session)) {
    return (
      <Page>
        {catalogError ? (
          <Notice tone="danger" action={<Button size="sm" onClick={loadCatalog}>{t("common.retry")}</Button>}>{catalogError}</Notice>
        ) : (
          // 多半几十毫秒就读完了：等得久才转圈，免得一闪而过
          <div className="grid place-items-center py-24 text-text-secondary [animation:subtitle-in_200ms_300ms_backwards]">
            <LoaderCircle size={26} className="animate-spin" aria-label={t("home.loading")} />
          </div>
        )}
      </Page>
    );
  }

  return session ? (
    <DubbingWorkbench
      key={session.id}
      session={session}
      onSession={updateSession}
      catalog={catalog}
      choice={choice}
      onChoice={setChoice}
      active={active}
      onBack={close}
      onRestart={() => open(createDubbingSession(session.subtitle_path, session.video_path ?? undefined))}
      busyRef={busy}
    />
  ) : (
    <DubbingStart
      active={active}
      error={error}
      opening={opening}
      onStart={(subtitle, video) => open(createDubbingSession(subtitle, video))}
      onOpen={(id) => open(getDubbingSession(id))}
      onDeleted={(id) => { if (localStorage.getItem(LAST_SESSION_KEY) === id) localStorage.removeItem(LAST_SESSION_KEY); }}
    />
  );
}
