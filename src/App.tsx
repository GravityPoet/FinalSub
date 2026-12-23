import { lazy, Suspense } from "react";
import { Navigate, Route, RouterProvider, createBrowserRouter, createRoutesFromElements, useRouteError } from "react-router-dom";
import { ErrorBoundary } from "./components/ErrorBoundary";
import Layout from "./components/Layout";
import { I18nProvider } from "./lib/i18n";
import { ThemeProvider } from "./lib/theme";
import "./index.css";

const TasksPage = lazy(() => import("./pages/TasksPage"));
const ModelsPage = lazy(() => import("./pages/ModelsPage"));
const TranslationPage = lazy(() => import("./pages/TranslationPage"));
const VoiceProfilesPage = lazy(() => import("./pages/VoiceProfilesPage"));
const LogsPage = lazy(() => import("./pages/LogsPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));

/** 路由会自己接住渲染错误；抛回去，统一交给应用的错误页。 */
function Rethrow(): never {
  throw useRouteError();
}

// 用数据路由而不是 <BrowserRouter>：离开页面前的“还没保存”提醒靠它的 useBlocker。
const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<Layout />} errorElement={<Rethrow />}>
    <Route path="/" element={null} />
    <Route path="/tasks" element={<TasksPage />} />
    <Route path="/models" element={<ModelsPage />} />
    <Route path="/translation" element={<TranslationPage />} />
    <Route path="/voices" element={<VoiceProfilesPage />} />
    <Route path="/logs" element={<LogsPage />} />
    <Route path="/dubbing" element={null} />
    <Route path="/proofread" element={null} />
    <Route path="/subtitle-merge" element={null} />
    <Route path="/settings" element={<SettingsPage />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Route>,
));

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <I18nProvider>
          <Suspense fallback={<div className="min-h-screen bg-app-bg" />}>
            <RouterProvider router={router} />
          </Suspense>
        </I18nProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
