import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/shell/AppShell.tsx';
import { CurrencyProvider } from './components/shell/CurrencyToggle.tsx';
import { CommandCenter } from './screens/CommandCenter.tsx';
import { CvJdStudio } from './screens/CvJdStudio.tsx';
import { Pipeline } from './screens/Pipeline.tsx';
import { Planner } from './screens/Planner.tsx';
import { Finance } from './screens/Finance.tsx';
import { TaxVault } from './screens/TaxVault.tsx';
import { Guide } from './screens/Guide.tsx';

export function App() {
  return (
    <CurrencyProvider>
      <AppShell>
        <Routes>
          <Route path="/" element={<CommandCenter />} />
          <Route path="/studio" element={<CvJdStudio />} />
          <Route path="/pipeline" element={<Pipeline />} />
          <Route path="/planner" element={<Planner />} />
          <Route path="/finance" element={<Finance />} />
          <Route path="/tax" element={<TaxVault />} />
          <Route path="/guide" element={<Guide />} />
          {/* The vault used to live under /finance; keep old links working. */}
          <Route path="/finance/tax" element={<Navigate to="/tax" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
    </CurrencyProvider>
  );
}
