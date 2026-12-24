import { Suspense, type ComponentType } from "react";
import { Navigate, Route, RouterProvider, createBrowserRouter, createRoutesFromElements, useRouteError } from "react-router-dom";
import { ErrorBoundary } from "./components/ErrorBoundary";
import Layout from "./components/Layout";
import { I18nProvider } from "./lib/i18n";
import { ThemeProvider } from "./lib/theme";
import "./index.css";

/** 页面和它第一眼要显示的内容都备好了才换过去；备好之前旧页面一直在，不会先空一下再跳出内容。 */
const page = (load: () => Promise<{ default: ComponentType; firstLook?: () => Promise<unknown> }>) => async () => {
  const { default: Component, firstLook } = await load();
  return { Component, loader: firstLook && (() => firstLook()), shouldRevalidate: () => false };
};

const blank = <div className="min-h-screen bg-app-bg" />;

/** 路由会自己接住渲染错误；抛回去，统一交给应用的错误页。 */
function Rethrow(): never {
  throw useRouteError();
}

// 用数据路由而不是 <BrowserRouter>：离开页面前的“还没保存”提醒靠它的 useBlocker。
const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<Layout />} errorElement={<Rethrow />} hydrateFallbackElement={blank}>
    <Route path="/" element={null} />
    <Route path="/tasks" lazy={page(() => import("./pages/TasksPage"))} />
    <Route path="/models" lazy={page(() => import("./pages/ModelsPage"))} />
    <Route path="/translation" lazy={page(() => import("./pages/TranslationPage"))} />
    <Route path="/voices" lazy={page(() => import("./pages/VoiceProfilesPage"))} />
    <Route path="/logs" lazy={page(() => import("./pages/LogsPage"))} />
    <Route path="/dubbing" element={null} />
    <Route path="/proofread" element={null} />
    <Route path="/subtitle-merge" element={null} />
    <Route path="/settings" lazy={page(() => import("./pages/SettingsPage"))} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Route>,
));

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <I18nProvider>
          <Suspense fallback={blank}>
            <RouterProvider router={router} />
          </Suspense>
        </I18nProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
