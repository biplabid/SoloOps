import { useState } from 'react';
import type { Currency, Job, JobStage } from '@soloops/shared';
import { api } from '../lib/api';
import { toMinor } from '../lib/format';
import { CURRENCIES, STAGE, STAGES } from '../lib/meta';
import { useAction } from '../lib/queries';
import { Button, Field, Input, Select, Sheet, Textarea, Toggle } from '../ui/kit';

/** Create or edit an opportunity. */
export function JobForm({ open, onClose, job, defaultStage }: { open: boolean; onClose: () => void; job?: Job | null; defaultStage?: JobStage }) {
  const editing = !!job;
  const [f, setF] = useState(() => ({
    company: job?.company ?? '',
    role: job?.role ?? '',
    stage: job?.stage ?? defaultStage ?? ('sourced' as JobStage),
    engagementType: job?.engagementType ?? 'contract',
    source: job?.source ?? 'linkedin',
    remote: job?.remote ?? true,
    remoteRegion: job?.remoteRegion ?? 'us_overlap',
    location: job?.location ?? '',
    rate: job?.rate ? String(job.rate.minor / 100) : '',
    rateMax: job?.rateMaxMinor ? String(job.rateMaxMinor / 100) : '',
    rateCurrency: (job?.rate?.currency ?? 'USD') as Currency,
    ratePeriod: job?.ratePeriod ?? 'hour',
    probability: String(job?.probability ?? 20),
    expectedValue: job?.expectedValueUsdMinor ? String(job.expectedValueUsdMinor / 100) : '',
    jdUrl: job?.jdUrl ?? '',
    jdText: job?.jdText ?? '',
    contactName: job?.contactName ?? '',
    contactEmail: job?.contactEmail ?? '',
    nextActionAt: job?.nextActionAt ? job.nextActionAt.slice(0, 16) : '',
    nextActionNote: job?.nextActionNote ?? '',
    cvVersionTag: job?.cvVersionTag ?? '',
  }));
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = useAction(
    (payload: Record<string, unknown>) =>
      editing ? api.patch<Job>(`/jobs/${job!.id}`, payload) : api.post<Job>('/jobs', payload),
    { invalidate: [['jobs']], success: editing ? 'Opportunity updated' : 'Opportunity added' },
  );

  const submit = () => {
    const nn = (s: string) => (s.trim() ? s.trim() : null);
    const payload: Record<string, unknown> = {
      company: f.company.trim(),
      role: f.role.trim(),
      engagementType: f.engagementType,
      source: f.source,
      remote: f.remote,
      remoteRegion: f.remote ? f.remoteRegion : null,
      location: nn(f.location),
      rate: f.rate ? { minor: toMinor(f.rate), currency: f.rateCurrency } : null,
      rateMaxMinor: f.rateMax ? toMinor(f.rateMax) : null,
      ratePeriod: f.rate ? f.ratePeriod : null,
      probability: Math.max(0, Math.min(100, Number(f.probability) || 0)),
      expectedValueUsdMinor: f.expectedValue ? toMinor(f.expectedValue) : null,
      jdUrl: nn(f.jdUrl),
      jdText: nn(f.jdText),
      contactName: nn(f.contactName),
      contactEmail: nn(f.contactEmail),
      nextActionAt: f.nextActionAt ? new Date(f.nextActionAt).toISOString() : null,
      nextActionNote: nn(f.nextActionNote),
      cvVersionTag: nn(f.cvVersionTag),
    };
    // Stage changes on an existing job go through /stage so they are logged.
    if (!editing) payload.stage = f.stage;
    save.mutate(payload, { onSuccess: onClose });
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={editing ? `Edit · ${job!.company}` : 'New opportunity'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} disabled={!f.company.trim() || !f.role.trim()} onClick={submit}>
            {editing ? 'Save' : 'Add opportunity'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Company" className="col-span-2 sm:col-span-1">
          <Input value={f.company} onChange={(e) => set('company', e.target.value)} placeholder="Stripe" autoFocus />
        </Field>
        <Field label="Role" className="col-span-2 sm:col-span-1">
          <Input value={f.role} onChange={(e) => set('role', e.target.value)} placeholder="Staff Frontend Eng" />
        </Field>
        {!editing && (
          <Field label="Stage">
            <Select value={f.stage} onChange={(e) => set('stage', e.target.value as JobStage)}>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE[s].label}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Engagement">
          <Select value={f.engagementType} onChange={(e) => set('engagementType', e.target.value as typeof f.engagementType)}>
            <option value="contract">Contract</option>
            <option value="retainer">Retainer</option>
            <option value="project">Project</option>
            <option value="full_time">Full-time</option>
          </Select>
        </Field>
        <Field label="Source">
          <Select value={f.source} onChange={(e) => set('source', e.target.value as typeof f.source)}>
            <option value="linkedin">LinkedIn</option>
            <option value="upwork">Upwork</option>
            <option value="referral">Referral</option>
            <option value="inbound">Inbound</option>
            <option value="job_board">Job board</option>
            <option value="other">Other</option>
          </Select>
        </Field>
        <Field label="Close probability %">
          <Input type="number" min={0} max={100} value={f.probability} onChange={(e) => set('probability', e.target.value)} />
        </Field>

        <div className="col-span-2 flex items-center justify-between rounded-md bg-slate-50 px-3 py-2">
          <span className="text-[13px] text-ink-2">Remote</span>
          <Toggle checked={f.remote} onChange={(v) => set('remote', v)} label="Remote" />
        </div>
        {f.remote ? (
          <Field label="Timezone overlap">
            <Select value={f.remoteRegion} onChange={(e) => set('remoteRegion', e.target.value as typeof f.remoteRegion)}>
              <option value="global">Global</option>
              <option value="us_overlap">US overlap</option>
              <option value="eu">EU</option>
              <option value="apac">APAC</option>
              <option value="other">Other</option>
            </Select>
          </Field>
        ) : (
          <Field label="Location">
            <Input value={f.location} onChange={(e) => set('location', e.target.value)} placeholder="Bengaluru" />
          </Field>
        )}
        <Field label="CV version tag">
          <Input value={f.cvVersionTag} onChange={(e) => set('cvVersionTag', e.target.value)} placeholder="v2.4-FinTech" />
        </Field>

        <Field label="Rate">
          <div className="flex gap-1.5">
            <Select className="!w-20" value={f.rateCurrency} onChange={(e) => set('rateCurrency', e.target.value as Currency)}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
            <Input inputMode="decimal" value={f.rate} onChange={(e) => set('rate', e.target.value)} placeholder="95" />
          </div>
        </Field>
        <Field label="Rate max / period">
          <div className="flex gap-1.5">
            <Input inputMode="decimal" value={f.rateMax} onChange={(e) => set('rateMax', e.target.value)} placeholder="120" />
            <Select className="!w-24" value={f.ratePeriod} onChange={(e) => set('ratePeriod', e.target.value as typeof f.ratePeriod)}>
              <option value="hour">/hr</option>
              <option value="day">/day</option>
              <option value="month">/mo</option>
              <option value="year">/yr</option>
              <option value="fixed">fixed</option>
            </Select>
          </div>
        </Field>
        <Field label="Expected value (USD)" hint="Contract value for the forecast" className="col-span-2 sm:col-span-1">
          <Input inputMode="decimal" value={f.expectedValue} onChange={(e) => set('expectedValue', e.target.value)} placeholder="40000" />
        </Field>
        <Field label="JD link" className="col-span-2 sm:col-span-1">
          <Input value={f.jdUrl} onChange={(e) => set('jdUrl', e.target.value)} placeholder="https://..." />
        </Field>
        <Field label="Job description" hint="Paste it here so Studio can tailor your CV" className="col-span-2">
          <Textarea rows={5} value={f.jdText} onChange={(e) => set('jdText', e.target.value)} />
        </Field>
        <Field label="Contact">
          <Input value={f.contactName} onChange={(e) => set('contactName', e.target.value)} placeholder="Recruiter name" />
        </Field>
        <Field label="Contact email">
          <Input type="email" value={f.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} />
        </Field>
        <Field label="Next action at">
          <Input type="datetime-local" value={f.nextActionAt} onChange={(e) => set('nextActionAt', e.target.value)} />
        </Field>
        <Field label="Next action">
          <Input value={f.nextActionNote} onChange={(e) => set('nextActionNote', e.target.value)} placeholder="Follow up on intro call" />
        </Field>
      </div>
    </Sheet>
  );
}
