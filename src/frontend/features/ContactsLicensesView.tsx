import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileText, Lock, Plus, Trash2, UploadCloud, X } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../lib/api';
import { ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { formatINR } from '../../shared/decimal';

type LicenseDoc = { name: string; mime: string; base64: string; size: number };

const EMPTY_DOC: LicenseDoc = { name: '', mime: '', base64: '', size: 0 };
const MAX_DOC_BYTES = 5 * 1024 * 1024;
const DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

function LicenseUpload({ doc, onChange }: { doc: LicenseDoc; onChange: (doc: LicenseDoc) => void }) {
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const isImage = doc.mime.startsWith('image/');

  const pick = (file?: File) => {
    if (!file) return;
    if (!DOC_TYPES.includes(file.type)) {
      setError('Only PDF, JPG or PNG files can be attached.');
      return;
    }
    if (file.size > MAX_DOC_BYTES) {
      setError(`This file is ${fileSize(file.size)}. Choose one under 5 MB.`);
      return;
    }
    setError('');
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      onChange({ name: file.name, mime: file.type, base64: res.split(',')[1] || '', size: file.size });
    };
    reader.onerror = () => setError('The file could not be read. Try selecting it again.');
    reader.readAsDataURL(file);
  };

  return (
    <div>
      <span className="mb-1 block">Attach Scan / PDF (optional)</span>

      {doc.name ? (
        <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
          {isImage ? (
            <img
              src={`data:${doc.mime};base64,${doc.base64}`}
              alt=""
              className="h-12 w-12 shrink-0 rounded-lg border border-emerald-200 object-cover"
            />
          ) : (
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-600">
              <FileText className="h-5 w-5" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold text-slate-900">{doc.name}</div>
            <div className="mt-0.5 flex items-center gap-1 text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Ready to save · {fileSize(doc.size)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onChange(EMPTY_DOC)}
            aria-label="Remove file"
            className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            pick(e.dataTransfer.files?.[0]);
          }}
          className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors focus-within:ring-4 focus-within:ring-blue-100 ${
            dragging ? 'border-[#0D59D9] bg-blue-50' : 'border-slate-300 bg-slate-50 hover:border-[#0D59D9] hover:bg-blue-50/60'
          }`}
        >
          <span
            className={`flex h-12 w-12 items-center justify-center rounded-full bg-[#0D59D9] text-white transition-transform ${
              dragging ? 'scale-110' : ''
            }`}
          >
            <UploadCloud className="h-6 w-6" />
          </span>
          <span className="text-sm font-semibold text-slate-900">
            {dragging ? 'Drop the file here' : 'Drag your certificate here'}
          </span>
          <span className="text-slate-500">
            or <span className="font-semibold text-[#0D59D9] underline">browse files</span> · PDF, JPG, PNG up to 5 MB
          </span>
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png"
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = '';
            }}
            className="sr-only"
          />
        </label>
      )}

      {error && (
        <p role="alert" className="mt-1.5 font-medium text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

export function ContactsLicensesView({ initialMode }: { initialMode: 'CONTACTS' | 'LICENSES' }) {
  const [mode, setMode] = useState<'CUSTOMERS' | 'SUPPLIERS' | 'BOOK' | 'LICENSES'>(
    initialMode === 'LICENSES' ? 'LICENSES' : 'BOOK'
  );
  const [customers, setCustomers] = useState<Array<{ _id: string; name: string; phone: string; gstin: string; outstandingBalance: number }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ _id: string; name: string; phone: string; gstin: string; outstandingBalance: number }>>([]);
  const [contacts, setContacts] = useState<Array<{ _id: string; name: string; companyName: string; category: string; isPrivate: boolean; phones: string[]; emails: string[]; notes: string }>>([]);
  const [canAccessPrivate, setCanAccessPrivate] = useState(false);
  const [licenses, setLicenses] = useState<Array<{ _id: string; licenseType: string; title: string; registrationNumber: string; issuingAuthority: string; issueDate: string; expiryDate: string | null; status: string; hasDocument: boolean }>>([]);
  const [search, setSearch] = useState('');

  const [contactModal, setContactModal] = useState(false);
  const [partyModal, setPartyModal] = useState<'CUSTOMER' | 'SUPPLIER' | null>(null);
  const [licenseModal, setLicenseModal] = useState(false);

  const [cName, setCName] = useState('');
  const [cCompany, setCCompany] = useState('');
  const [cCat, setCCat] = useState<'BUSINESS_PARTNER' | 'VENDOR' | 'PRIVATE'>('BUSINESS_PARTNER');
  const [cPrivate, setCPrivate] = useState(false);
  const [cPhone, setCPhone] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cNotes, setCNotes] = useState('');

  const [pName, setPName] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pGstin, setPGstin] = useState('');

  const [lType, setLType] = useState('TRADE_LICENSE');
  const [lTitle, setLTitle] = useState('');
  const [lRegNo, setLRegNo] = useState('');
  const [lAuth, setLAuth] = useState('');
  const [lIssue, setLIssue] = useState('2026-04-01');
  const [lExpiry, setLExpiry] = useState('2027-03-31');
  const [lDoc, setLDoc] = useState<LicenseDoc>(EMPTY_DOC);

  useEffect(() => {
    setMode(initialMode === 'LICENSES' ? 'LICENSES' : 'BOOK');
  }, [initialMode]);

  const load = async () => {
    const [cu, su, bk, li] = await Promise.all([
      apiRequest<{ customers: typeof customers }>('/api/contacts/customers'),
      apiRequest<{ suppliers: typeof suppliers }>('/api/contacts/suppliers'),
      apiRequest<{ contacts: typeof contacts; canAccessPrivate: boolean }>('/api/contacts/book'),
      apiRequest<{ licenses: typeof licenses }>('/api/contacts/licenses'),
    ]);
    setCustomers(cu.customers);
    setSuppliers(su.suppliers);
    setContacts(bk.contacts);
    setCanAccessPrivate(bk.canAccessPrivate);
    setLicenses(li.licenses);
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreateContact = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/contacts/book', {
      method: 'POST',
      body: JSON.stringify({
        name: cName,
        companyName: cCompany,
        category: cPrivate ? 'PRIVATE' : cCat,
        isPrivate: cPrivate,
        phones: cPhone ? [cPhone] : [],
        emails: cEmail ? [cEmail] : [],
        notes: cNotes,
      }),
    });
    setContactModal(false);
    setCName('');
    await load();
  };

  const handleCreateParty = async (e: React.FormEvent) => {
    e.preventDefault();
    const path = partyModal === 'CUSTOMER' ? '/api/contacts/customers' : '/api/contacts/suppliers';
    await apiRequest(path, {
      method: 'POST',
      body: JSON.stringify({ name: pName, phone: pPhone, gstin: pGstin }),
    });
    setPartyModal(null);
    setPName('');
    setPPhone('');
    setPGstin('');
    await load();
  };

  const handleCreateLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/contacts/licenses', {
      method: 'POST',
      body: JSON.stringify({
        licenseType: lType,
        title: lTitle,
        registrationNumber: lRegNo,
        issuingAuthority: lAuth,
        issueDate: lIssue,
        expiryDate: lExpiry || null,
        documentName: lDoc.name,
        documentMime: lDoc.mime,
        documentBase64: lDoc.base64,
      }),
    });
    setLicenseModal(false);
    setLTitle('');
    setLRegNo('');
    setLDoc(EMPTY_DOC);
    await load();
  };

  return (
    <PageFrame
      title={mode === 'LICENSES' ? 'Licenses & Compliance Vault' : 'Master Contact Book & Parties'}
      subtitle={
        mode === 'LICENSES'
          ? 'Track GST registration, PAN, FSSAI, Trade Licenses, expiry reminders, and documents'
          : 'Customers, Suppliers, Business Partners, and RBAC-protected Private Contact Book'
      }
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadProtectedFile('/api/admin/exports/customers?format=csv', 'nexinven-customers.csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>
          {mode === 'LICENSES' ? (
            <button
              type="button"
              onClick={() => setLicenseModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add License / Document</span>
            </button>
          ) : mode === 'CUSTOMERS' ? (
            <button
              type="button"
              onClick={() => setPartyModal('CUSTOMER')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Customer</span>
            </button>
          ) : mode === 'SUPPLIERS' ? (
            <button
              type="button"
              onClick={() => setPartyModal('SUPPLIER')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Supplier</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setContactModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Contact</span>
            </button>
          )}
        </div>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {(
            [
              ['BOOK', 'Contact Book'],
              ['CUSTOMERS', 'Customers'],
              ['SUPPLIERS', 'Suppliers'],
              ['LICENSES', 'Licenses & Registrations'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMode(k)}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
                mode === k ? 'bg-[#0D59D9] text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, phone, GSTIN..."
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
        />
      </div>

      {mode === 'BOOK' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {contacts
            .filter((c) => !search || c.name.toLowerCase().includes(search.toLowerCase()))
            .map((c) => (
              <div key={c._id} className="rounded-xl border border-slate-200/80 bg-white p-4 text-xs">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900">
                      {c.isPrivate && <Lock className="h-3.5 w-3.5 text-amber-600" />}
                      <span>{c.name}</span>
                    </div>
                    <div className="text-slate-500">
                      {c.companyName || c.category} {c.isPrivate ? '· Private Vault' : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/contacts/book/${c._id}`, { method: 'DELETE' });
                      await load();
                    }}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-3 space-y-1 font-mono text-[11px] text-slate-700">
                  {c.phones.map((ph, i) => <div key={i}>{ph}</div>)}
                  {c.emails.map((em, i) => <div key={i}>{em}</div>)}
                </div>
                {c.notes && <p className="mt-2 border-t border-slate-100 pt-2 text-slate-600">{c.notes}</p>}
              </div>
            ))}
        </div>
      )}

      {mode === 'CUSTOMERS' && (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2">Customer Name</th>
                <th className="py-2">Phone</th>
                <th className="py-2">GSTIN</th>
                <th className="py-2 text-right">Receivable Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.map((c) => (
                <tr key={c._id}>
                  <td className="py-2.5 font-semibold">{c.name}</td>
                  <td className="py-2.5 font-mono">{c.phone}</td>
                  <td className="py-2.5 font-mono text-slate-500">{c.gstin || '-'}</td>
                  <td className="py-2.5 text-right font-mono font-bold tabular-nums">{formatINR(c.outstandingBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {mode === 'SUPPLIERS' && (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2">Supplier Name</th>
                <th className="py-2">Phone</th>
                <th className="py-2">GSTIN</th>
                <th className="py-2 text-right">Payable Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suppliers.map((s) => (
                <tr key={s._id}>
                  <td className="py-2.5 font-semibold">{s.name}</td>
                  <td className="py-2.5 font-mono">{s.phone}</td>
                  <td className="py-2.5 font-mono text-slate-500">{s.gstin || '-'}</td>
                  <td className="py-2.5 text-right font-mono font-bold tabular-nums">{formatINR(s.outstandingBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {mode === 'LICENSES' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {licenses.map((l) => (
            <div key={l._id} className="rounded-xl border border-slate-200/80 bg-white p-5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-500">{l.licenseType.replace('_', ' ')}</span>
                <span
                  className={`font-semibold ${
                    l.status === 'ACTIVE'
                      ? 'text-emerald-700'
                      : l.status === 'EXPIRING_SOON'
                        ? 'text-amber-700'
                        : 'text-red-700'
                  }`}
                >
                  {l.status.replace('_', ' ')}
                </span>
              </div>
              <div className="mt-1 font-display text-sm font-bold text-slate-900">{l.title}</div>
              <div className="mt-1 font-mono text-slate-700">Reg: {l.registrationNumber}</div>
              <div className="mt-2 text-slate-500">
                Issued: {new Date(l.issueDate).toLocaleDateString('en-IN')} · Expiry:{' '}
                {l.expiryDate ? new Date(l.expiryDate).toLocaleDateString('en-IN') : 'Perpetual'}
              </div>
              {l.hasDocument && (
                <button
                  type="button"
                  onClick={() => downloadProtectedFile(`/api/contacts/licenses/${l._id}/document`, `${l.registrationNumber}.pdf`)}
                  className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#0D59D9] hover:underline"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download Certificate</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <ModalDialog open={contactModal} onClose={() => setContactModal(false)} title="Add Contact">
        <form onSubmit={handleCreateContact} className="space-y-3 text-xs">
          <input required value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Contact Name" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <input value={cCompany} onChange={(e) => setCCompany(e.target.value)} placeholder="Company / Firm" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <div className="grid grid-cols-2 gap-3">
            <input value={cPhone} onChange={(e) => setCPhone(e.target.value)} placeholder="Phone" className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
            <input value={cEmail} onChange={(e) => setCEmail(e.target.value)} placeholder="Email" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          </div>
          <select value={cCat} onChange={(e) => setCCat(e.target.value as typeof cCat)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
            <option value="BUSINESS_PARTNER">Business Partner</option>
            <option value="VENDOR">Vendor</option>
          </select>
          {canAccessPrivate && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={cPrivate} onChange={(e) => setCPrivate(e.target.checked)} />
              <span>Mark as Private Contact (Owner-restricted RBAC)</span>
            </label>
          )}
          <textarea value={cNotes} onChange={(e) => setCNotes(e.target.value)} placeholder="Notes" className="w-full rounded-lg border border-slate-200 p-2.5" />
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">Save Contact</button>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(partyModal)} onClose={() => setPartyModal(null)} title={`Add ${partyModal}`}>
        <form onSubmit={handleCreateParty} className="space-y-3 text-xs">
          <input required value={pName} onChange={(e) => setPName(e.target.value)} placeholder="Full / Firm Name" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <input value={pPhone} onChange={(e) => setPPhone(e.target.value)} placeholder="Phone" className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
          <input value={pGstin} onChange={(e) => setPGstin(e.target.value)} placeholder="GSTIN (optional)" className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono uppercase" />
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">Save</button>
        </form>
      </ModalDialog>

      <ModalDialog open={licenseModal} onClose={() => setLicenseModal(false)} title="Register License / Compliance Document">
        <form onSubmit={handleCreateLicense} className="space-y-3 text-xs">
          <select value={lType} onChange={(e) => setLType(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
            <option value="TRADE_LICENSE">Trade License</option>
            <option value="GST_REGISTRATION">GST Registration</option>
            <option value="FSSAI">FSSAI License</option>
            <option value="PAN_CARD">PAN Card</option>
            <option value="SHOP_ESTABLISHMENT">Shop & Establishment</option>
          </select>
          <input required value={lTitle} onChange={(e) => setLTitle(e.target.value)} placeholder="Document Title" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <input required value={lRegNo} onChange={(e) => setLRegNo(e.target.value)} placeholder="Registration / License No." className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
          <input value={lAuth} onChange={(e) => setLAuth(e.target.value)} placeholder="Issuing Authority" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block">Issue Date</label>
              <input type="date" value={lIssue} onChange={(e) => setLIssue(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block">Expiry Date</label>
              <input type="date" value={lExpiry} onChange={(e) => setLExpiry(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
            </div>
          </div>
          <LicenseUpload doc={lDoc} onChange={setLDoc} />
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">Save License Record</button>
        </form>
      </ModalDialog>
    </PageFrame>
  );
}