import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Routes, Route } from "react-router-dom";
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

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <I18nProvider>
          <BrowserRouter>
            <Suspense fallback={<div className="min-h-screen bg-app-bg" />}>
              <Routes>
                <Route element={<Layout />}>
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
                </Route>
              </Routes>
            </Suspense>
          </BrowserRouter>
        </I18nProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
