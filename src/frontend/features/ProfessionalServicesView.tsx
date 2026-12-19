import React, { useEffect, useState } from 'react';
import { Briefcase, CalendarClock, Plus, Scale } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { useAuth } from '../contexts/AuthContext';

interface ClientDoc {
  _id: string;
  name: string;
  companyName: string;
  clientType: string;
  email: string;
  phone: string;
  panMasked: string;
  gstin: string;
  documentsRequested: Array<{ title: string; status: string }>;
}

interface ComplianceItem {
  _id: string;
  clientName: string;
  category: string;
  title: string;
  dueDate: string;
  status: string;
  filingReference: string;
}

interface LegalCaseItem {
  _id: string;
  clientName: string;
  caseNumber: string;
  title: string;
  courtOrForum: string;
  opposingParty: string;
  status: string;
  nextHearingDate?: string | null;
}

export function ProfessionalServicesView() {
  const { hasPermission } = useAuth();
  const canClients = hasPermission('professional:clients');
  const canCompliance = hasPermission('professional:compliance');
  const canCases = hasPermission('professional:cases');

  const [tab, setTab] = useState<'CLIENTS' | 'COMPLIANCE' | 'CASES'>(
    canClients ? 'CLIENTS' : canCompliance ? 'COMPLIANCE' : 'CASES'
  );
  const [clients, setClients] = useState<ClientDoc[]>([]);
  const [tasks, setTasks] = useState<ComplianceItem[]>([]);
  const [cases, setCases] = useState<LegalCaseItem[]>([]);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const [modal, setModal] = useState<'CLIENT' | 'TASK' | 'CASE' | null>(null);
  const [cName, setCName] = useState('');
  const [cCompany, setCCompany] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cPan, setCPan] = useState('');
  const [cGstin, setCGstin] = useState('');

  const [tClient, setTClient] = useState('');
  const [tCat, setTCat] = useState('GST');
  const [tTitle, setTTitle] = useState('');
  const [tDue, setTDue] = useState(new Date().toISOString().slice(0, 10));

  const [lClient, setLClient] = useState('');
  const [lNo, setLNo] = useState('');
  const [lTitle, setLTitle] = useState('');
  const [lCourt, setLCourt] = useState('');
  const [lHearing, setLHearing] = useState('');

  const load = async () => {
    try {
      const promises: Promise<void>[] = [];
      if (canClients) {
        promises.push(apiRequest<{ clients: ClientDoc[] }>('/api/professional/clients').then((r) => setClients(r.clients || [])));
      }
      if (canCompliance) {
        promises.push(apiRequest<{ tasks: ComplianceItem[] }>('/api/professional/compliance').then((r) => setTasks(r.tasks || [])));
      }
      if (canCases) {
        promises.push(apiRequest<{ cases: LegalCaseItem[] }>('/api/professional/cases').then((r) => setCases(r.cases || [])));
      }
      await Promise.all(promises);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleAddClient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/professional/clients', {
        method: 'POST',
        body: JSON.stringify({ name: cName, companyName: cCompany, email: cEmail, phone: cPhone, pan: cPan, gstin: cGstin }),
      });
      setModal(null);
      setCName(''); setCCompany(''); setCEmail(''); setCPhone(''); setCPan(''); setCGstin('');
      setFeedback('Client record added.');
      await load();
    } catch (err) { setError((err as Error).message); }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/professional/compliance', {
        method: 'POST',
        body: JSON.stringify({ clientName: tClient, category: tCat, title: tTitle, dueDate: tDue }),
      });
      setModal(null);
      setTClient(''); setTTitle('');
      setFeedback('Compliance task scheduled.');
      await load();
    } catch (err) { setError((err as Error).message); }
  };

  const handleAddCase = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/professional/cases', {
        method: 'POST',
        body: JSON.stringify({ clientName: lClient, caseNumber: lNo, title: lTitle, courtOrForum: lCourt, nextHearingDate: lHearing || null }),
      });
      setModal(null);
      setLClient(''); setLNo(''); setLTitle(''); setLCourt(''); setLHearing('');
      setFeedback('Legal case added.');
      await load();
    } catch (err) { setError((err as Error).message); }
  };

  const markTaskStatus = async (id: string, status: string) => {
    await apiRequest(`/api/professional/compliance/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await load();
  };

  return (
    <PageFrame
      title="Clients & Professional Practice"
      subtitle="Tenant-isolated client records, compliance calendar & legal case management"
      actions={
        <div className="flex gap-2">
          {canClients && (
            <button type="button" onClick={() => setModal('CLIENT')} className="inline-flex items-center gap-1 rounded-lg bg-[#0F766E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#115E59]">
              <Plus className="h-3.5 w-3.5" /> Add Client
            </button>
          )}
          {canCompliance && (
            <button type="button" onClick={() => setModal('TASK')} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <CalendarClock className="h-3.5 w-3.5" /> Add Task
            </button>
          )}
          {canCases && (
            <button type="button" onClick={() => setModal('CASE')} className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-700 hover:bg-violet-100">
              <Scale className="h-3.5 w-3.5" /> Add Case
            </button>
          )}
        </div>
      }
    >
      <div className="flex gap-2 rounded-xl border border-slate-200 bg-white p-2 text-xs">
        {canClients && (
          <button type="button" onClick={() => setTab('CLIENTS')} className={`rounded-lg px-3.5 py-2 font-semibold ${tab === 'CLIENTS' ? 'bg-[#0F766E] text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            Clients ({clients.length})
          </button>
        )}
        {canCompliance && (
          <button type="button" onClick={() => setTab('COMPLIANCE')} className={`rounded-lg px-3.5 py-2 font-semibold ${tab === 'COMPLIANCE' ? 'bg-[#0F766E] text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            Compliance Calendar ({tasks.length})
          </button>
        )}
        {canCases && (
          <button type="button" onClick={() => setTab('CASES')} className={`rounded-lg px-3.5 py-2 font-semibold ${tab === 'CASES' ? 'bg-violet-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            Legal Cases ({cases.length})
          </button>
        )}
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}
      {feedback && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{feedback}</div>}

      {tab === 'CLIENTS' && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {clients.length === 0 ? (
            <div className="col-span-full rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
              <Briefcase className="mx-auto mb-2 h-8 w-8 text-slate-300" />
              No clients added yet.
            </div>
          ) : (
            clients.map((c) => (
              <div key={c._id} className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
                <div className="font-bold text-slate-900">{c.name}</div>
                {c.companyName && <div className="text-slate-600">{c.companyName}</div>}
                <div className="mt-1 text-[11px] text-slate-500">{c.email} {c.phone && `· ${c.phone}`}</div>
                {c.panMasked && <div className="mt-1 font-mono text-[11px] text-slate-600">PAN: {c.panMasked}</div>}
                {c.gstin && <div className="font-mono text-[11px] text-slate-600">GSTIN: {c.gstin}</div>}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'COMPLIANCE' && (
        <div className="space-y-2.5 text-xs">
          <p className="text-[11px] text-slate-500">
            Note: Marking a task <strong>PREPARED</strong> tracks internal readiness; mark <strong>FILED_CONFIRMED</strong> only after submitting on the respective government portal.
          </p>
          {tasks.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-slate-500">No compliance tasks scheduled.</div>
          ) : (
            tasks.map((t) => (
              <div key={t._id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold">{t.category}</span>
                    <span className="font-bold text-slate-900">{t.title}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">Client: {t.clientName} · Due: {new Date(t.dueDate).toLocaleDateString('en-IN')}</div>
                </div>
                <select
                  value={t.status}
                  onChange={(e) => markTaskStatus(t._id, e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="IN_PROGRESS">IN_PROGRESS</option>
                  <option value="PREPARED">PREPARED</option>
                  <option value="FILED_CONFIRMED">FILED_CONFIRMED</option>
                  <option value="OVERDUE">OVERDUE</option>
                </select>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'CASES' && (
        <div className="space-y-2.5 text-xs">
          {cases.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-slate-500">No legal cases tracked yet.</div>
          ) : (
            cases.map((c) => (
              <div key={c._id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-slate-900">
                    <span className="font-mono text-violet-700">{c.caseNumber}</span> · {c.title}
                  </div>
                  <span className="rounded bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-800">{c.status}</span>
                </div>
                <div className="mt-1 text-[11px] text-slate-600">
                  Client: {c.clientName} {c.courtOrForum && `· Forum: ${c.courtOrForum}`}
                  {c.nextHearingDate && ` · Next Hearing: ${new Date(c.nextHearingDate).toLocaleDateString('en-IN')}`}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      <ModalDialog open={modal === 'CLIENT'} onClose={() => setModal(null)} title="Add Practice Client">
        <form onSubmit={handleAddClient} className="space-y-3 text-xs">
          <input required value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Contact / Client Name" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <input value={cCompany} onChange={(e) => setCCompany(e.target.value)} placeholder="Firm / Company Name" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <div className="grid grid-cols-2 gap-2.5">
            <input type="email" value={cEmail} onChange={(e) => setCEmail(e.target.value)} placeholder="Email" className="rounded-lg border border-slate-200 px-3 py-2" />
            <input value={cPhone} onChange={(e) => setCPhone(e.target.value)} placeholder="Phone" className="rounded-lg border border-slate-200 px-3 py-2" />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <input value={cPan} onChange={(e) => setCPan(e.target.value.toUpperCase())} placeholder="PAN (masked on save)" className="rounded-lg border border-slate-200 px-3 py-2 font-mono uppercase" />
            <input value={cGstin} onChange={(e) => setCGstin(e.target.value.toUpperCase())} placeholder="GSTIN (Optional)" className="rounded-lg border border-slate-200 px-3 py-2 font-mono uppercase" />
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#0F766E] py-2 font-semibold text-white">Save Client</button>
        </form>
      </ModalDialog>

      <ModalDialog open={modal === 'TASK'} onClose={() => setModal(null)} title="Add Compliance Task">
        <form onSubmit={handleAddTask} className="space-y-3 text-xs">
          <input required value={tClient} onChange={(e) => setTClient(e.target.value)} placeholder="Client Name" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <select value={tCat} onChange={(e) => setTCat(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2">
            <option value="GST">GST</option><option value="INCOME_TAX">Income Tax</option><option value="TDS">TDS/TCS</option><option value="ROC_MCA">ROC / MCA</option><option value="LEGAL">Legal</option><option value="AUDIT">Audit</option>
          </select>
          <input required value={tTitle} onChange={(e) => setTTitle(e.target.value)} placeholder="Task Title (e.g., GSTR-3B Monthly)" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <input required type="date" value={tDue} onChange={(e) => setTDue(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <button type="submit" className="w-full rounded-lg bg-[#0F766E] py-2 font-semibold text-white">Schedule Task</button>
        </form>
      </ModalDialog>

      <ModalDialog open={modal === 'CASE'} onClose={() => setModal(null)} title="Add Legal Case">
        <form onSubmit={handleAddCase} className="space-y-3 text-xs">
          <input required value={lClient} onChange={(e) => setLClient(e.target.value)} placeholder="Client Name" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <div className="grid grid-cols-2 gap-2.5">
            <input required value={lNo} onChange={(e) => setLNo(e.target.value)} placeholder="Case Number" className="rounded-lg border border-slate-200 px-3 py-2 font-mono" />
            <input value={lHearing} onChange={(e) => setLHearing(e.target.value)} type="date" className="rounded-lg border border-slate-200 px-3 py-2" />
          </div>
          <input required value={lTitle} onChange={(e) => setLTitle(e.target.value)} placeholder="Matter / Case Title" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <input value={lCourt} onChange={(e) => setLCourt(e.target.value)} placeholder="Court / Tribunal / Forum" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <button type="submit" className="w-full rounded-lg bg-violet-700 py-2 font-semibold text-white">Save Case</button>
        </form>
      </ModalDialog>
    </PageFrame>
  );
}
