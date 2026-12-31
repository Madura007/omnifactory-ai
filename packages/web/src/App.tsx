import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { DashboardPage } from './pages/DashboardPage';
import { ComposerPage } from './pages/ComposerPage';
import { SystemWorkbenchPage } from './pages/SystemWorkbenchPage';
import { IntegrationPage } from './pages/IntegrationPage';
import { AiCommandCenterPage } from './pages/AiCommandCenterPage';
import { BlueprintPage } from './pages/BlueprintPage';

export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/composer" element={<ComposerPage />} />
        <Route path="/systems/:code" element={<SystemWorkbenchPage />} />
        <Route path="/integration" element={<IntegrationPage />} />
        <Route path="/ai" element={<AiCommandCenterPage />} />
        <Route path="/blueprint" element={<BlueprintPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
