import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ROUTES,
  type CvProfile,
  type CvTailorResponse,
  type JobList,
  type SoloOpsDocument,
  type SummaryTone,
} from '@soloops/shared';
import {
  AtsGauge,
  CvBlockToggle,
  CvPreview,
  FitIndicators,
  KeywordChip,
} from '../components/domain/studio.tsx';
import { BaseCvSheet } from '../components/domain/base-cv.tsx';
import {
  Badge,
  Button,
  Card,
  Caption,
  EmptyState,
  ErrorState,
  Icon,
  SectionHeader,
  SegmentedControl,
  Skeleton,
  Toast,
} from '../components/ui/index.tsx';
import { ApiRequestError, api, apiUrl } from '../lib/api.ts';

const TONES: Array<{ value: SummaryTone; label: string }> = [
  { value: 'impact', label: 'Impact' },
  { value: 'executive', label: 'Executive' },
  { value: 'technical', label: 'Technical' },
  { value: 'concise', label: 'Concise' },
];

/**
 * CV & JD Studio.
 *
 * The tailor call is a mutation, not a query: it writes a run row and costs a
 * model call, so it only fires when the user asks for it. Keyword chips queue
 * locally and are sent with the next run, which is what makes the projected
 * score meaningful.
 */
export function CvJdStudio() {
  const queryClient = useQueryClient();
  const [view, setView] = useState<'analyzer' | 'builder'>('analyzer');
  const [jobId, setJobId] = useState<string>('');
  const [jdText, setJdText] = useState('');
  const [tone, setTone] = useState<SummaryTone>('impact');
  const [queued, setQueued] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [jdOpen, setJdOpen] = useState(false);
  const [baseCvOpen, setBaseCvOpen] = useState(false);

  const profileQuery = useQuery({
    queryKey: ['cv', 'profile'],
    queryFn: () => api.get<CvProfile>(`${API_ROUTES.cv}/profile`),
  });

  const jobsQuery = useQuery({
    queryKey: ['jobs', 'tailorable'],
    queryFn: () => api.get<JobList>(API_ROUTES.jobs, { limit: 50, sort: 'updated_desc' }),
  });

  const tailor = useMutation({
    mutationFn: () =>
      api.post<CvTailorResponse>(API_ROUTES.cvTailor, {
        jobId: jobId || undefined,
        jdText: jobId ? undefined : jdText,
        tone,
        injectKeywords: queued,
      }),
    onSuccess: (result) => {
      setQueued([]);
      setToast(
        result.llmUsed
          ? `Tailored at ${result.atsScore}% ATS`
          : `Scored at ${result.atsScore}% ATS (heuristics only)`,
      );
      window.setTimeout(() => setToast(null), 2600);
      // The run updates the opportunity's ATS badge server-side.
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  const toggleBlock = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.patch(`${API_ROUTES.cv}/blocks/${id}`, { enabled }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['cv', 'profile'] }),
  });

  /** Files the rendered CV in SoloOps/01_Tailored_CVs. */
  const [cvDoc, setCvDoc] = useState<SoloOpsDocument | null>(null);
  const cvToDrive = useMutation({
    mutationFn: (runId: string) =>
      api.post<SoloOpsDocument>(`${API_ROUTES.cvTailor}/${runId}/drive`),
    onSuccess: setCvDoc,
  });

  const result = tailor.data;
  const profile = profileQuery.data;

  /** Projected score including the chips queued since the last run. */
  const projected = useMemo(() => {
    if (!result) return null;
    if (queued.length === 0) return result.atsScore;
    // The server already told us where injections land; approximate the
    // in-between state by crediting the queued terms' weight.
    const total = result.keywords.reduce((n, k) => n + k.weight, 0);
    const gained = result.keywords
      .filter((k) => queued.includes(k.keyword))
      .reduce((n, k) => n + (k.status === 'weak' ? k.weight / 2 : k.weight), 0);
    return Math.min(100, Math.round(result.atsScore + (gained / total) * 100));
  }, [result, queued]);

  const canRun = Boolean(jobId) || jdText.trim().length >= 40;
  const selectedJob = jobsQuery.data?.items.find((j) => j.id === jobId);

  return (
    <div className="flex flex-col gap-space-md">
      {/* Which CV every score is measured against, and the way to replace it. */}
      <Card className="flex items-center gap-space-sm py-space-sm">
        <Icon name="badge" size={20} className="text-primary shrink-0" />
        <div className="flex-1 min-w-0">
          <Caption>Base CV</Caption>
          <p className="font-body-sm text-body-sm text-on-surface truncate">
            {profile
              ? `${profile.name}${profile.headline ? ` — ${profile.headline}` : ''} · ${
                  (profile.blocks ?? []).length
                } sections`
              : profileQuery.isPending
                ? 'Loading…'
                : 'None yet'}
          </p>
        </div>
        <Button variant="primary" icon="upload_file" onClick={() => setBaseCvOpen(true)}>
          {profile ? 'Replace' : 'Upload'}
        </Button>
      </Card>
      <BaseCvSheet
        open={baseCvOpen}
        onClose={() => {
          setBaseCvOpen(false);
          // Results on screen were scored against the old CV.
          tailor.reset();
        }}
        current={profile}
      />
      <Card className="flex items-center gap-space-md">
        <AtsGauge
          score={result?.atsScore ?? 0}
          projected={projected ?? undefined}
        />
        <div className="flex-1 min-w-0 space-y-space-xs">
          <Caption>Target opportunity</Caption>
          <select
            value={jobId}
            onChange={(event) => {
              setJobId(event.target.value);
              setQueued([]);
              tailor.reset();
            }}
            className="w-full bg-surface-container rounded-lg px-space-sm py-1.5 font-body-md text-body-md text-on-surface border border-outline-variant focus:border-primary"
          >
            <option value="">Paste a JD manually{'…'}</option>
            {(jobsQuery.data?.items ?? []).map((job) => (
              // An opportunity with no stored JD cannot be tailored against;
              // the API rejects it. Saying so in the option is kinder than
              // letting the user pick it and fail on submit.
              <option key={job.id} value={job.id} disabled={!job.jdText}>
                {job.company} {'—'} {job.role}
                {job.jdText ? '' : '  (no JD on file)'}
              </option>
            ))}
          </select>

          {result ? (
            <div className="flex items-center gap-1 flex-wrap">
              <Badge tone={result.band === 'strong' ? 'success' : result.band === 'moderate' ? 'warning' : 'danger'}>
                {result.band}
              </Badge>
              <Badge tone="neutral">{result.matchedCount} matched</Badge>
              <Badge tone="danger">{result.missingCount} missing</Badge>
              {!result.llmUsed ? (
                <Badge tone="warning" icon="info">
                  Heuristics
                </Badge>
              ) : null}
            </div>
          ) : (
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              Pick an opportunity or paste a job description, then tailor.
            </p>
          )}
        </div>

        {/* Export actions. Only meaningful once a tailoring exists, because
            both endpoints render a stored run by id. */}
        {result ? (
          <div className="flex flex-col gap-1.5 shrink-0">
            <a
              href={apiUrl(`${API_ROUTES.cvTailor}/${result.id}/pdf`, { download: '1' })}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary-container px-3 h-9 text-sm font-medium text-on-primary shadow-primary hover:opacity-95"
            >
              <Icon name="download" size={16} />
              Export Tailored PDF
            </a>
            <Button
              icon="cloud_upload"
              onClick={() => cvToDrive.mutate(result.id)}
              loading={cvToDrive.isPending}
            >
              {cvDoc ? 'Re-file in Drive' : 'Save to Drive'}
            </Button>
            {cvDoc?.webViewLink ? (
              <a
                href={cvDoc.webViewLink}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-[11px] font-medium text-success-fg hover:underline"
              >
                <Icon name="cloud_done" size={14} />
                Open in Drive
              </a>
            ) : null}
          </div>
        ) : null}
      </Card>

      {/* JD input when no opportunity is selected */}
      {!jobId ? (
        <Card className="space-y-space-sm">
          <Caption>Job description</Caption>
          <textarea
            value={jdText}
            onChange={(event) => setJdText(event.target.value)}
            rows={5}
            placeholder="Paste the full job description here (at least 40 characters)."
            className="w-full bg-surface-container-low rounded-lg p-space-sm font-body-sm text-body-sm text-on-surface border border-outline-variant focus:border-primary resize-y"
          />
          <p className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
            {jdText.trim().length} chars
          </p>
        </Card>
      ) : selectedJob?.jdText ? (
        <Card>
          <button
            type="button"
            onClick={() => setJdOpen((open) => !open)}
            className="w-full flex items-center justify-between gap-space-sm"
          >
            <Caption>Stored job description</Caption>
            <Icon name={jdOpen ? 'expand_less' : 'expand_more'} size={18} />
          </button>
          {jdOpen ? (
            <p className="font-body-sm text-body-sm text-on-surface-variant mt-space-sm whitespace-pre-wrap">
              {selectedJob.jdText}
            </p>
          ) : null}
        </Card>
      ) : null}

      {/* Tone + run */}
      <Card className="space-y-space-sm">
        <Caption>Summary tone</Caption>
        <div className="flex items-center gap-space-sm flex-wrap">
          <SegmentedControl options={TONES} value={tone} onChange={setTone} />
          <Button
            variant="primary"
            icon="auto_awesome"
            onClick={() => tailor.mutate()}
            disabled={!canRun}
            loading={tailor.isPending}
            className="ml-auto"
          >
            {queued.length > 0 ? `Tailor (+${queued.length})` : 'Tailor CV'}
          </Button>
        </div>
        {!canRun ? (
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            Select an opportunity, or paste at least 40 characters of a JD.
          </p>
        ) : null}
      </Card>

      {tailor.isError ? (
        <ErrorState
          message={
            tailor.error instanceof ApiRequestError
              ? tailor.error.message
              : 'Tailoring failed.'
          }
          requestId={tailor.error instanceof ApiRequestError ? tailor.error.requestId : undefined}
          onRetry={() => tailor.mutate()}
        />
      ) : null}

      {/* View switch */}
      <SegmentedControl
        options={[
          { value: 'analyzer', label: 'JD & gap analyzer' },
          { value: 'builder', label: 'CV builder' },
        ]}
        value={view}
        onChange={setView}
        className="self-start"
      />

      {view === 'analyzer' ? (
        <Card className="space-y-space-md">
          <SectionHeader
            title="Keyword alignment"
            meta={result ? `${result.keywords.length} terms` : undefined}
          />
          {tailor.isPending ? (
            <Skeleton className="h-32" />
          ) : result ? (
            <>
              <div className="space-y-space-sm">
                <div>
                  <Caption className="block mb-space-xs">Matched</Caption>
                  <div className="flex flex-wrap gap-1">
                    {result.keywords
                      .filter((k) => k.status === 'matched')
                      .map((k) => (
                        <KeywordChip key={k.keyword} keyword={k} />
                      ))}
                  </div>
                </div>

                <div>
                  <Caption className="block mb-space-xs">
                    Missing or weak {'—'} tap to queue for the next run
                  </Caption>
                  <div className="flex flex-wrap gap-1">
                    {result.keywords
                      .filter((k) => k.status !== 'matched')
                      .map((k) => (
                        <KeywordChip
                          key={k.keyword}
                          keyword={k}
                          queued={queued.includes(k.keyword)}
                          onInject={(term) =>
                            setQueued((current) =>
                              current.includes(term)
                                ? current.filter((t) => t !== term)
                                : [...current, term],
                            )
                          }
                        />
                      ))}
                  </div>
                </div>
              </div>

              <div className="border-t border-outline-variant/40 pt-space-md">
                <Caption className="block mb-space-sm">Fit indicators</Caption>
                <FitIndicators indicators={result.fitIndicators} />
              </div>
            </>
          ) : (
            <EmptyState
              icon="radar"
              title="No scan yet"
              detail="Tailor the CV to see which JD keywords your experience already evidences."
            />
          )}
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-space-md">
          <Card className="space-y-space-md">
            <SectionHeader title="Experience blocks" />
            {profileQuery.isPending ? (
              <Skeleton className="h-40" />
            ) : profileQuery.isError ? (
              <ErrorState
                message="Could not load your CV profile."
                onRetry={() => void profileQuery.refetch()}
              />
            ) : (
              <div className="divide-y divide-outline-variant/40">
                {(profile?.blocks ?? []).map((block) => (
                  <CvBlockToggle
                    key={block.id}
                    title={block.title}
                    organisation={block.organisation}
                    enabled={block.enabled}
                    relevance={
                      result?.tailoredBlocks.find((b) => b.blockId === block.id)?.relevance
                    }
                    onToggle={() =>
                      toggleBlock.mutate({ id: block.id, enabled: !block.enabled })
                    }
                  />
                ))}
              </div>
            )}

            {result ? (
              <div className="border-t border-outline-variant/40 pt-space-md space-y-space-sm">
                <div className="flex items-center justify-between">
                  <Caption>Tailored summary</Caption>
                  <Badge tone="primary">{result.tone}</Badge>
                </div>
                <p className="font-body-md text-body-md text-on-surface leading-snug">
                  {result.tailoredSummary}
                </p>
                {result.model ? (
                  <p className="font-label-mono-xs text-label-mono-xs text-on-surface-variant">
                    {result.model}
                  </p>
                ) : null}
              </div>
            ) : null}
          </Card>

          <div className="space-y-space-sm">
            <Caption>Live preview</Caption>
            {profile && result ? (
              <CvPreview
                name={profile.name}
                headline={profile.headline}
                summary={result.tailoredSummary}
                blocks={result.tailoredBlocks}
              />
            ) : profile ? (
              <CvPreview
                name={profile.name}
                headline={profile.headline}
                summary={profile.summary}
                blocks={(profile.blocks ?? [])
                  .filter((b) => b.enabled)
                  .map((b) => ({
                    blockId: b.id,
                    title: b.title,
                    relevance: 0,
                    bullets: b.bullets,
                    recommended: true,
                  }))}
              />
            ) : (
              <Skeleton className="aspect-[1/1.414]" />
            )}
          </div>
        </div>
      )}

      {toast ? <Toast message={toast} /> : null}
    </div>
  );
}
