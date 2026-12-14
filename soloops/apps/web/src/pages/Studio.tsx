import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCheck, CloudUpload, FileDown, History, PenLine, Plus, ScanSearch, Sparkles, Trash2, TriangleAlert, Wand2 } from 'lucide-react';
import type { CvBlock, CvTailorResponse, SummaryTone } from '@soloops/shared';
import { api } from '../lib/api';
import { longDate } from '../lib/format';
import { useAction, useJobs, useProfile, useTailorHistory } from '../lib/queries';
import { Badge, Button, Card, CardHead, cx, Empty, ErrorBox, Field, Input, PageHead, Segmented, Select, Sheet, Spinner, Textarea, Toggle } from '../ui/kit';

function AtsRing({ score, projected }: { score: number; projected?: number }) {
  const color = score >= 85 ? '#10B981' : score >= 70 ? '#F59E0B' : '#F43F5E';
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-[76px] w-[76px] shrink-0">
      <svg viewBox="0 0 76 76" className="h-full w-full -rotate-90">
        <circle cx="38" cy="38" r={r} fill="none" stroke="#E2E8F0" strokeWidth="7" />
        <circle cx="38" cy="38" r={r} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono text-[20px] font-bold leading-none">{score}</span>
        <span className="font-mono text-[8px] uppercase tracking-wider text-ink-3">ATS fit</span>
        {projected !== undefined && projected > score && <span className="font-mono text-[9px] text-emerald-700">→{projected}</span>}
      </div>
    </div>
  );
}

function Analyzer() {
  const [params] = useSearchParams();
  const jobs = useJobs();
  const history = useTailorHistory();
  const [jobId, setJobId] = useState(params.get('job') ?? '');
  const [jd, setJd] = useState('');
  const [tone, setTone] = useState<SummaryTone>('impact');
  const [inject, setInject] = useState<string[]>([]);
  const [result, setResult] = useState<CvTailorResponse | null>(null);
  const [lastAnalysisOnly, setLastAnalysisOnly] = useState(true);

  const withJd = (jobs.data?.items ?? []).filter((j) => j.jdText);
  const selected = withJd.find((j) => j.id === jobId);
  useEffect(() => {
    if (!jobId && !jd && withJd.length) setJobId(withJd[0]!.id);
  }, [withJd.length, jobId, jd, withJd]);

  const run = useAction(
    (v: { analysisOnly: boolean; keywords?: string[] }) =>
      api.post<CvTailorResponse>('/cv/tailor', {
        ...(jobId ? { jobId } : { jdText: jd }),
        tone,
        injectKeywords: v.keywords ?? inject,
        analysisOnly: v.analysisOnly,
      }),
    { invalidate: [['cv'], ['jobs']] },
  );
  const open = useAction((id: string) => api.get<CvTailorResponse>(`/cv/tailor/${id}`), { invalidate: [] });
  const drive = useAction((id: string) => api.post<{ state?: string }>(`/cv/tailor/${id}/drive`), {
    invalidate: [['documents']],
    success: (d) => (d?.state === 'stored' ? 'CV saved to Google Drive' : 'Queued for Drive upload'),
  });

  const go = (analysisOnly: boolean, keywords?: string[]) => {
    setLastAnalysisOnly(analysisOnly);
    run.mutate({ analysisOnly, keywords }, { onSuccess: setResult });
  };
  const canRun = !!jobId || jd.trim().length >= 40;
  const missing = result?.keywords.filter((k) => k.status === 'missing') ?? [];
  const matched = result?.keywords.filter((k) => k.status === 'matched') ?? [];
  const weak = result?.keywords.filter((k) => k.status === 'weak') ?? [];

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1 space-y-3">
            <Field label="Target opportunity">
              <Select value={jobId} onChange={(e) => setJobId(e.target.value)}>
                <option value="">Paste a JD instead…</option>
                {withJd.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.company} · {j.role}
                  </option>
                ))}
              </Select>
            </Field>
            {!jobId && (
              <Field label="Job description" hint="At least 40 characters. Add the JD to an opportunity to keep it.">
                <Textarea rows={6} value={jd} onChange={(e) => setJd(e.target.value)} placeholder="Paste the full job description…" />
              </Field>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Summary tone">
                <Select className="!w-36" value={tone} onChange={(e) => setTone(e.target.value as SummaryTone)}>
                  <option value="impact">Impact</option>
                  <option value="executive">Executive</option>
                  <option value="technical">Technical</option>
                  <option value="concise">Concise</option>
                </Select>
              </Field>
              <Button icon={<ScanSearch className="h-4 w-4" />} disabled={!canRun} busy={run.isPending && run.variables?.analysisOnly} onClick={() => go(true)}>
                Analyse gaps
              </Button>
              <Button variant="primary" icon={<Wand2 className="h-4 w-4" />} disabled={!canRun} busy={run.isPending && !run.variables?.analysisOnly} onClick={() => go(false)}>
                Tailor CV
              </Button>
            </div>
          </div>
          {result && <AtsRing score={result.atsScore} projected={result.projectedAtsScore} />}
        </div>
        {selected?.jdText && !result && (
          <details className="mt-3 rounded-md bg-slate-50 p-3 text-[12px] text-ink-2">
            <summary className="cursor-pointer font-medium text-ink">Target JD</summary>
            <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap">{selected.jdText}</p>
          </details>
        )}
        {!withJd.length && !jd && (
          <p className="mt-3 text-[12px] text-ink-3">Tip: paste a job description into an opportunity in Pipeline, then pick it here.</p>
        )}
      </Card>

      {run.error && <ErrorBox error={run.error} />}

      {result && (
        <>
          <Card>
            <CardHead
              icon={<Sparkles className="h-4 w-4" />}
              title="Keyword alignment"
              sub={`${result.matchedCount} matched · ${result.missingCount} missing${result.llmUsed ? ` · rewritten by ${result.model}` : ' · heuristic mode'}`}
              right={
                <div className="flex gap-1.5">
                  <a href={`/api/cv/tailor/${result.id}/pdf`} target="_blank" rel="noreferrer">
                    <Button icon={<FileDown className="h-4 w-4" />}>PDF</Button>
                  </a>
                  <Button icon={<CloudUpload className="h-4 w-4" />} busy={drive.isPending} onClick={() => drive.mutate(result.id)}>
                    Drive
                  </Button>
                </div>
              }
            />
            {matched.length > 0 && (
              <div className="mb-3">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                  <CheckCheck className="h-4 w-4" /> Matched ({matched.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {matched.map((k) => (
                    <span key={k.keyword} className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 font-mono text-[11px]">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      {k.keyword}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {weak.length > 0 && (
              <div className="mb-3">
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-700">Weak evidence ({weak.length})</div>
                <div className="flex flex-wrap gap-1.5">
                  {weak.map((k) => (
                    <span key={k.keyword} className="rounded bg-amber-50 px-2 py-1 font-mono text-[11px] text-amber-800">
                      {k.keyword}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {missing.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-rose-700">
                    <TriangleAlert className="h-4 w-4" /> Missing signals (tap to inject)
                  </span>
                  {inject.length > 0 && (
                    <Button variant="micro" busy={run.isPending} onClick={() => go(lastAnalysisOnly)}>
                      Re-score with {inject.length}
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {missing.map((k) => {
                    const on = inject.includes(k.keyword);
                    return (
                      <button
                        key={k.keyword}
                        onClick={() => setInject((xs) => (on ? xs.filter((x) => x !== k.keyword) : [...xs, k.keyword]))}
                        className={cx('rounded px-2 py-1 font-mono text-[11px]', on ? 'bg-brand text-white' : 'bg-rose-50 text-rose-700 hover:bg-rose-100')}
                      >
                        {on ? '✓' : '+'} {k.keyword}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] text-ink-4">Only inject skills you genuinely have; the rewrite will foreground them.</p>
              </div>
            )}
          </Card>

          {result.fitIndicators.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {result.fitIndicators.map((f) => (
                <Card key={f.label} className="!p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">{f.label}</span>
                    <Badge tone={f.verdict === 'pass' ? 'good' : f.verdict === 'partial' ? 'warn' : 'bad'}>{f.verdict}</Badge>
                  </div>
                  <p className="mt-1 text-[12px] text-ink-2">{f.detail}</p>
                </Card>
              ))}
            </div>
          )}

          <Card>
            <CardHead icon={<PenLine className="h-4 w-4" />} title="Tailored CV" sub={`Tone: ${result.tone}`} />
            <p className="mb-4 rounded-md bg-brand-soft p-3 text-[13px] leading-5">{result.tailoredSummary || 'Add a summary in Modular CV to get one rewritten.'}</p>
            <div className="space-y-3">
              {result.tailoredBlocks.map((b) => (
                <div key={b.blockId} className={cx('rounded-md border p-3', b.recommended ? 'border-line' : 'border-dashed border-slate-300 opacity-70')}>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-head text-[14px] font-semibold">{b.title}</span>
                    <Badge tone={b.recommended ? 'good' : 'muted'}>{Math.round(b.relevance * 100)}% relevant</Badge>
                  </div>
                  <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-2">
                    {b.bullets.map((x, i) => (
                      <li key={i}>{x}</li>
                    ))}
                  </ul>
                </div>
              ))}
              {!result.tailoredBlocks.length && <Empty title="No CV blocks to tailor">Add experience in the Modular CV tab first.</Empty>}
            </div>
          </Card>
        </>
      )}

      <Card>
        <CardHead icon={<History className="h-4 w-4" />} title="Tailoring history" />
        {history.isLoading ? (
          <Spinner />
        ) : history.data?.length ? (
          <ul className="divide-y divide-line">
            {history.data.map((h) => (
              <li key={h.id}>
                <button className="flex w-full items-center gap-3 py-2 text-left hover:bg-slate-50" onClick={() => open.mutate(h.id, { onSuccess: setResult })}>
                  <span className={cx('w-10 font-mono text-[13px] font-semibold', h.atsScore >= 85 ? 'text-emerald-700' : h.atsScore >= 70 ? 'text-amber-700' : 'text-rose-700')}>{h.atsScore}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{h.company ? `${h.company} · ${h.role}` : 'Pasted JD'}</span>
                  <span className="font-mono text-[11px] text-ink-3">{longDate(h.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-ink-3">No runs yet.</p>
        )}
      </Card>
    </div>
  );
}

function BlockForm({ block, onClose }: { block: CvBlock | null; onClose: () => void }) {
  const [f, setF] = useState({
    kind: block?.kind ?? 'experience',
    title: block?.title ?? '',
    organisation: block?.organisation ?? '',
    startDate: block?.startDate ?? '',
    endDate: block?.endDate ?? '',
    bullets: (block?.bullets ?? []).join('\n'),
    skills: (block?.skills ?? []).join(', '),
  });
  const save = useAction(
    () => {
      const payload = {
        kind: f.kind,
        title: f.title.trim(),
        organisation: f.organisation.trim() || null,
        startDate: f.startDate.trim() || null,
        endDate: f.endDate.trim() || null,
        bullets: f.bullets.split('\n').map((s) => s.replace(/^[-•*]\s*/, '').trim()).filter(Boolean),
        skills: f.skills.split(',').map((s) => s.trim()).filter(Boolean),
      };
      return block ? api.patch(`/cv/blocks/${block.id}`, payload) : api.post('/cv/blocks', payload);
    },
    { invalidate: [['cv']], success: block ? 'Block saved' : 'Block added' },
  );
  return (
    <Sheet
      open
      wide
      onClose={onClose}
      title={block ? 'Edit CV block' : 'Add CV block'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!f.title.trim()} busy={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type">
          <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as CvBlock['kind'] })}>
            <option value="experience">Experience</option>
            <option value="project">Project</option>
            <option value="education">Education</option>
            <option value="certification">Certification</option>
            <option value="skill_group">Skill group</option>
          </Select>
        </Field>
        <Field label="Organisation">
          <Input value={f.organisation} onChange={(e) => setF({ ...f, organisation: e.target.value })} placeholder="BCG" />
        </Field>
        <Field label="Title" className="col-span-2">
          <Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Senior Enterprise Architect" />
        </Field>
        <Field label="Start">
          <Input value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} placeholder="2021-04" />
        </Field>
        <Field label="End">
          <Input value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} placeholder="Present" />
        </Field>
        <Field label="Bullets (one per line)" className="col-span-2">
          <Textarea rows={7} value={f.bullets} onChange={(e) => setF({ ...f, bullets: e.target.value })} placeholder={'Led SAP S/4HANA transformation across 12 plants…\nCut close cycle from 9 to 4 days…'} />
        </Field>
        <Field label="Skills (comma separated)" className="col-span-2">
          <Input value={f.skills} onChange={(e) => setF({ ...f, skills: e.target.value })} placeholder="TOGAF, GCP, SAP S/4HANA" />
        </Field>
      </div>
    </Sheet>
  );
}

function ModularCv() {
  const profile = useProfile();
  const p = profile.data;
  const [form, setForm] = useState<{ name: string; headline: string; summary: string; email: string; phone: string } | null>(null);
  const [editBlock, setEditBlock] = useState<CvBlock | 'new' | null>(null);
  useEffect(() => {
    if (p && !form) setForm({ name: p.name, headline: p.headline, summary: p.summary, email: p.email ?? '', phone: p.phone ?? '' });
  }, [p, form]);

  const saveProfile = useAction(
    () =>
      api.patch('/cv/profile', {
        name: form!.name.trim(),
        headline: form!.headline.trim(),
        summary: form!.summary.trim(),
        email: form!.email.trim() || null,
        phone: form!.phone.trim() || null,
      }),
    { invalidate: [['cv']], success: 'Profile saved' },
  );
  const toggle = useAction((v: { id: string; enabled: boolean }) => api.patch(`/cv/blocks/${v.id}`, { enabled: v.enabled }), { invalidate: [['cv']] });
  const remove = useAction((id: string) => api.del(`/cv/blocks/${id}`), { invalidate: [['cv']], success: 'Block removed' });

  if (profile.isLoading || !form) return profile.error ? <ErrorBox error={profile.error} onRetry={() => profile.refetch()} /> : <Spinner />;
  return (
    <div className="space-y-4">
      <Card>
        <CardHead title="Profile" sub="The header and summary every tailored CV starts from" />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Headline">
            <Input value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} placeholder="Senior Enterprise Architect · TOGAF · GCP PCA" />
          </Field>
          <Field label="Email">
            <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label="Phone">
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label="Summary" className="col-span-2">
            <Textarea rows={5} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
          </Field>
        </div>
        <div className="mt-3 flex justify-end">
          <Button variant="primary" busy={saveProfile.isPending} disabled={!form.name.trim()} onClick={() => saveProfile.mutate(undefined)}>
            Save profile
          </Button>
        </div>
      </Card>

      <Card>
        <CardHead
          title="CV blocks"
          sub="Toggle which blocks go into tailored CVs"
          right={
            <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditBlock('new')}>
              Block
            </Button>
          }
        />
        {p!.blocks.length ? (
          <ul className="space-y-2">
            {p!.blocks.map((b) => (
              <li key={b.id} className={cx('flex items-start gap-3 rounded-md border border-line p-3', !b.enabled && 'opacity-60')}>
                <Toggle checked={b.enabled} onChange={(v) => toggle.mutate({ id: b.id, enabled: v })} label={`Include ${b.title}`} />
                <button className="min-w-0 flex-1 text-left" onClick={() => setEditBlock(b)}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-head text-[14px] font-semibold">{b.title}</span>
                    <Badge tone="muted">{b.kind.replace('_', ' ')}</Badge>
                  </div>
                  <div className="text-[12px] text-ink-3">
                    {[b.organisation, [b.startDate, b.endDate].filter(Boolean).join(' – ')].filter(Boolean).join(' · ')}
                  </div>
                  <div className="text-[11px] text-ink-4">
                    {b.bullets.length} bullets{b.skills.length ? ` · ${b.skills.slice(0, 4).join(', ')}` : ''}
                  </div>
                </button>
                <button className="text-ink-4 hover:text-rose-600" aria-label="Delete block" onClick={() => confirm(`Delete "${b.title}"?`) && remove.mutate(b.id)}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No CV content yet" action={<Button variant="primary" onClick={() => setEditBlock('new')}>Add first block</Button>}>
            Add your roles, projects and certifications. The analyser scores and rewrites from these.
          </Empty>
        )}
      </Card>
      {editBlock && <BlockForm block={editBlock === 'new' ? null : editBlock} onClose={() => setEditBlock(null)} />}
    </div>
  );
}

export function StudioPage() {
  const [tab, setTab] = useState<'analyse' | 'cv'>('analyse');
  return (
    <div>
      <PageHead title="CV & JD studio" sub="Score your CV against a job, find the gaps, and tailor it." />
      <Segmented
        className="mb-4 w-full"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'analyse', label: 'JD & gap analyser' },
          { value: 'cv', label: 'Modular CV' },
        ]}
      />
      {tab === 'analyse' ? <Analyzer /> : <ModularCv />}
    </div>
  );
}
