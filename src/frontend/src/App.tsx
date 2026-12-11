import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { AiSettingsPage } from './features/ai-settings/AiSettingsPage';
import { AuthProvider, LoginPage, RegisterPage } from './features/auth';
import { CurriculumPage } from './features/curriculum/CurriculumPage';
import { ExamConfiguratorPage, ExamRunnerPage } from './features/exams';
import { HistoryDetailPage, HistoryPage } from './features/history';
import { PracticePage } from './features/practice';
import { SyllabusBuilderPage } from './features/syllabus';
import { VocabularyPage } from './features/vocabulary/VocabularyPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

function KeyedExamRunnerPage() {
  const { examId } = useParams<{ examId: string }>();
  return <ExamRunnerPage key={examId ?? ''} />;
}

export function AppRoutes() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />

        <Route element={<Layout />}>
          <Route path="/" element={<CurriculumPage />} />
          <Route path="/curriculum" element={<CurriculumPage />} />
          <Route
            path="/vocabulary"
            element={
              <ErrorBoundary>
                <VocabularyPage />
              </ErrorBoundary>
            }
          />
          <Route path="/settings/ai" element={<AiSettingsPage />} />

          <Route path="/practice" element={<PracticePage />} />
          <Route path="/practice/listening" element={<PracticePage initialSkill="Listening" />} />
          <Route path="/practice/speaking" element={<PracticePage initialSkill="Speaking" />} />
          <Route path="/practice/reading" element={<PracticePage initialSkill="Reading" />} />
          <Route path="/practice/writing" element={<PracticePage initialSkill="Writing" />} />

          <Route
            path="/exams"
            element={
              <ErrorBoundary>
                <ExamConfiguratorPage />
              </ErrorBoundary>
            }
          />
          <Route
            path="/exams/new"
            element={
              <ErrorBoundary>
                <ExamConfiguratorPage />
              </ErrorBoundary>
            }
          />
          <Route
            path="/exams/:examId"
            element={
              <ErrorBoundary>
                <KeyedExamRunnerPage />
              </ErrorBoundary>
            }
          />

          <Route
            path="/syllabi"
            element={
              <ErrorBoundary>
                <SyllabusBuilderPage />
              </ErrorBoundary>
            }
          />
          <Route
            path="/syllabus"
            element={
              <ErrorBoundary>
                <SyllabusBuilderPage />
              </ErrorBoundary>
            }
          />

          <Route
            path="/history"
            element={
              <ErrorBoundary>
                <HistoryPage />
              </ErrorBoundary>
            }
          />
          <Route
            path="/history/:attemptId"
            element={
              <ErrorBoundary>
                <HistoryDetailPage />
              </ErrorBoundary>
            }
          />

          <Route path="*" element={<Navigate to="/curriculum" replace />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
