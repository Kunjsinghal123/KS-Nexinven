import React, { useState } from 'react';
import { AuthProvider, useAuth } from './frontend/contexts/AuthContext';
import { AuthGate } from './frontend/components/AuthGate';
import { VerificationGate } from './frontend/components/VerificationGate';
import { NavSection, ShellLayout } from './frontend/components/ShellLayout';
import { DashboardView } from './frontend/features/DashboardView';
import { KiranaPosView } from './frontend/features/KiranaPosView';
import { InventoryView } from './frontend/features/InventoryView';
import { PurchasesView } from './frontend/features/PurchasesView';
import { FinanceView } from './frontend/features/FinanceView';
import { GstTallyView } from './frontend/features/GstTallyView';
import { ContactsLicensesView } from './frontend/features/ContactsLicensesView';
import { MigrationAdminView } from './frontend/features/MigrationAdminView';
import { ConnectedEcosystemView } from './frontend/features/ConnectedEcosystemView';
import { DeliveriesView } from './frontend/features/DeliveriesView';
import { ProfessionalServicesView } from './frontend/features/ProfessionalServicesView';

function NexinvenWorkspace() {
  const { loading, user } = useAuth();
  const [activeTab, setActiveTab] = useState<NavSection>('dashboard');

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4F7FC]">
        <div className="text-center">
          <div className="mx-auto inline-flex rounded-2xl border border-slate-200 bg-[#f7f7f7] px-4 py-2.5 shadow-sm">
            <img
              src="/assets/aistudio/image_c5ff2639.png"
              alt="NEXINVEN"
              className="h-14 w-auto object-contain"
            />
          </div>
          <p className="mt-3 text-sm font-medium text-slate-600">Loading NEXINVEN workspace...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  // Mandatory PAN & Aadhaar verification gate before dashboard/module access
  if (user.verificationStatus !== 'VERIFIED') {
    return <VerificationGate />;
  }

  return (
    <ShellLayout activeTab={activeTab} onSelectTab={setActiveTab}>
      {activeTab === 'dashboard' && <DashboardView onNavigate={setActiveTab} />}
      {activeTab === 'pos' && <KiranaPosView />}
      {activeTab === 'inventory' && <InventoryView />}
      {activeTab === 'purchases' && <PurchasesView />}
      {activeTab === 'ecosystem' && <ConnectedEcosystemView />}
      {activeTab === 'deliveries' && <DeliveriesView />}
      {activeTab === 'professional' && <ProfessionalServicesView />}
      {activeTab === 'finance' && <FinanceView />}
      {activeTab === 'gst_tally' && <GstTallyView />}
      {activeTab === 'contacts' && <ContactsLicensesView initialMode="CONTACTS" />}
      {activeTab === 'licenses' && <ContactsLicensesView initialMode="LICENSES" />}
      {activeTab === 'migration' && <MigrationAdminView initialTab="MIGRATION" />}
      {activeTab === 'settings' && <MigrationAdminView initialTab="SETTINGS" />}
    </ShellLayout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <NexinvenWorkspace />
    </AuthProvider>
  );
}
