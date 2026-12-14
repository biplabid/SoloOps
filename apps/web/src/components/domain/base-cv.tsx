import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  API_ROUTES,
  CV_IMPORT_MAX_BYTES,
  type CvBlockDraft,
  type CvImportRequest,
  type CvProfile,
  type CvProfileDraft,
} from '@soloops/shared';
import { api } from '../../lib/api.ts';
import { Badge, Button, Caption, IconButton, SegmentedControl, Sheet } from '../ui/index.tsx';
import { Field, FileInput, FormError, Select, TextArea, TextInput } from '../ui/form.tsx';

/**
 * "My base CV": upload a PDF or DOCX, or paste text, review what was read,
 * then replace the profile the Studio scores against.
 *
 * Two steps on purpose. The import only returns a draft; nothing is stored
 * until the user has seen it and pressed Replace, so a misread CV never
 * quietly overwrites a good one.
 */

const KIND_OPTIONS: Array<{ value: CvBlockDraft['kind']; label: string }> = [
  { value: 'experience', label: 'Experience' },
  { value: 'project', label: 'Project' },
  { value: 'education', label: 'Education' },
  { value: 'certification', label: 'Certification' },
  { value: 'skill_group', label: 'Skills' },
];

type Mode = 'file' | 'text';

function sourceFor(filename: string, mimeType: string): 'pdf' | 'docx' | null {
  const lower = filename.toLowerCase();
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx')) return 'docx';
  return null;
}

export function BaseCvSheet({
  open,
  onClose,
  current,
}: {
  open: boolean;
  onClose: () => void;
  current: CvProfile | undefined;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>('file');
  const [file, setFile] = useState<{ filename: string; mimeType: string; contentBase64: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<CvProfileDraft | null>(null);
  // Stable React keys for the draft's blocks. Position is not stable once a
  // block is removed, and the uncontrolled skills inputs would then show the
  // wrong block's text.
  const [blockKeys, setBlockKeys] = useState<number[]>([]);

  const importCv = useMutation({
    mutationFn: (input: CvImportRequest) => api.post<CvProfileDraft>(`${API_ROUTES.cv}/import`, input),
    onSuccess: (result) => {
      setBlockKeys(result.blocks.map((_, i) => i));
      setDraft(result);
    },
  });

  const save = useMutation({
    mutationFn: (body: CvProfileDraft) => api.put<CvProfile>(`${API_ROUTES.cv}/profile`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cv', 'profile'] });
      // Stored ATS scores are cleared server-side; refresh the badges.
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      close();
    },
  });

  function close() {
    setFile(null);
    setFileError(null);
    setText('');
    setDraft(null);
    importCv.reset();
    save.reset();
    onClose();
  }

  function read() {
    if (mode === 'text') {
      importCv.mutate({ source: 'text', text });
      return;
    }
    if (!file) return;
    const source = sourceFor(file.filename, file.mimeType);
    if (!source) return;
    importCv.mutate({ source, filename: file.filename, contentBase64: file.contentBase64 });
  }

  const canRead = mode === 'text' ? text.trim().length >= 80 : Boolean(file) && !fileError;

  const updateBlock = (index: number, patch: Partial<CvBlockDraft>) =>
    setDraft((d) =>
      d ? { ...d, blocks: d.blocks.map((b, i) => (i === index ? { ...b, ...patch } : b)) } : d,
    );

  return (
    <Sheet
      open={open}
      onClose={close}
      title={draft ? 'Review your base CV' : 'My base CV'}
      footer={
        draft ? (
          <div className="space-y-2">
            <p className="text-[11px] text-on-surface-variant">
              Replaces {current ? `"${current.name}"` : 'your current CV'} and clears the ATS scores on
              your opportunities, which were computed against it.
            </p>
            <div className="flex items-center gap-2">
              <Button onClick={() => setDraft(null)} disabled={save.isPending}>
                Back
              </Button>
              <Button
                variant="primary"
                className="flex-1"
                loading={save.isPending}
                disabled={draft.blocks.length === 0 || !draft.name.trim()}
                onClick={() => save.mutate(draft)}
              >
                Replace base CV
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="primary"
            className="w-full"
            icon="description"
            loading={importCv.isPending}
            disabled={!canRead}
            onClick={read}
          >
            {importCv.isPending ? 'Reading your CV…' : 'Read CV'}
          </Button>
        )
      }
    >
      {draft ? (
        <ReviewDraft
          draft={draft}
          blockKeys={blockKeys}
          error={save.error}
          onChange={(patch) => setDraft((d) => (d ? { ...d, ...patch } : d))}
          onBlockChange={updateBlock}
          onBlockRemove={(index) => {
            setBlockKeys((keys) => keys.filter((_, i) => i !== index));
            setDraft((d) => (d ? { ...d, blocks: d.blocks.filter((_, i) => i !== index) } : d));
          }}
        />
      ) : (
        <div className="space-y-space-md">
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            Your base CV is what every ATS score is measured against.
            {current ? (
              <>
                {' '}
                Currently: <span className="font-medium text-on-surface">{current.name}</span>
                {current.headline ? ` — ${current.headline}` : ''}.
              </>
            ) : null}
          </p>

          <SegmentedControl<Mode>
            options={[
              { value: 'file', label: 'Upload PDF / DOCX' },
              { value: 'text', label: 'Paste text' },
            ]}
            value={mode}
            onChange={setMode}
          />

          {mode === 'file' ? (
            <Field label="CV file" hint={`PDF or DOCX, up to ${CV_IMPORT_MAX_BYTES / 1024 / 1024} MB`}>
              <FileInput
                accept="application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                maxBytes={CV_IMPORT_MAX_BYTES}
                disabled={importCv.isPending}
                onFile={(f) => {
                  const ok = sourceFor(f.filename, f.mimeType);
                  setFile(f);
                  setFileError(
                    ok ? null : 'Only PDF and .docx files can be read. Save older .doc files as .docx first.',
                  );
                }}
              />
              {file && !fileError ? (
                <span className="mt-1 block text-[11px] text-on-surface-variant">{file.filename}</span>
              ) : null}
              {fileError ? <span className="mt-1 block text-[11px] text-danger">{fileError}</span> : null}
            </Field>
          ) : (
            <Field label="CV text" hint={`${text.trim().length} chars`}>
              <TextArea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={14}
                placeholder="Paste your whole CV here: summary, every role with its bullets, education and skills."
                disabled={importCv.isPending}
              />
            </Field>
          )}

          {importCv.isPending ? (
            <p className="text-[11px] text-on-surface-variant">
              Claude is reading the CV and splitting it into roles, bullets and skills. This can take up to a
              minute for a long CV.
            </p>
          ) : null}
          <FormError error={importCv.error} />
        </div>
      )}
    </Sheet>
  );
}

function ReviewDraft({
  draft,
  blockKeys,
  error,
  onChange,
  onBlockChange,
  onBlockRemove,
}: {
  draft: CvProfileDraft;
  blockKeys: number[];
  error: unknown;
  onChange: (patch: Partial<CvProfileDraft>) => void;
  onBlockChange: (index: number, patch: Partial<CvBlockDraft>) => void;
  onBlockRemove: (index: number) => void;
}) {
  return (
    <div className="space-y-space-md">
      <p className="font-body-sm text-body-sm text-on-surface-variant">
        Check what was read and fix anything wrong. Skills drive keyword matching, so make sure each role
        lists the tools it used.
      </p>
      <FormError error={error} />

      <div className="space-y-3">
        <Field label="Name" required>
          <TextInput value={draft.name} onChange={(e) => onChange({ name: e.target.value })} />
        </Field>
        <Field label="Headline">
          <TextInput value={draft.headline} onChange={(e) => onChange({ headline: e.target.value })} />
        </Field>
        <Field label="Summary">
          <TextArea rows={4} value={draft.summary} onChange={(e) => onChange({ summary: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Email">
            <TextInput
              value={draft.email ?? ''}
              onChange={(e) => onChange({ email: e.target.value.trim() || null })}
            />
          </Field>
          <Field label="Phone">
            <TextInput
              value={draft.phone ?? ''}
              onChange={(e) => onChange({ phone: e.target.value.trim() || null })}
            />
          </Field>
        </div>
        {draft.links.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {draft.links.map((l) => (
              <Badge key={l.url} tone="neutral" icon="link">
                {l.label}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between border-t border-outline-variant/40 pt-space-md">
        <Caption>Sections</Caption>
        <Badge tone="neutral">{draft.blocks.length}</Badge>
      </div>

      <div className="space-y-space-sm">
        {draft.blocks.map((block, index) => (
          <div
            key={blockKeys[index] ?? index}
            className="rounded-lg border border-outline-variant bg-surface-container-lowest p-space-sm space-y-2"
          >
            <div className="flex items-start gap-2">
              <div className="flex-1 grid grid-cols-[1fr_144px] gap-2">
                <TextInput
                  aria-label="Title"
                  value={block.title}
                  onChange={(e) => onBlockChange(index, { title: e.target.value })}
                />
                <Select
                  aria-label="Section type"
                  value={block.kind}
                  options={KIND_OPTIONS}
                  onChange={(e) => onBlockChange(index, { kind: e.target.value as CvBlockDraft['kind'] })}
                />
              </div>
              <IconButton icon="delete" label="Remove section" onClick={() => onBlockRemove(index)} />
            </div>
            {block.kind !== 'skill_group' ? (
              <div className="grid grid-cols-[1fr_88px_88px] gap-2">
                <TextInput
                  aria-label="Organisation"
                  placeholder="Organisation"
                  value={block.organisation ?? ''}
                  onChange={(e) => onBlockChange(index, { organisation: e.target.value || null })}
                />
                <TextInput
                  aria-label="Start"
                  placeholder="Start"
                  value={block.startDate ?? ''}
                  maxLength={20}
                  onChange={(e) => onBlockChange(index, { startDate: e.target.value || null })}
                />
                <TextInput
                  aria-label="End"
                  placeholder="End"
                  value={block.endDate ?? ''}
                  maxLength={20}
                  onChange={(e) => onBlockChange(index, { endDate: e.target.value || null })}
                />
              </div>
            ) : null}
            {block.kind !== 'skill_group' ? (
              <Field label="Bullets" hint="one per line">
                <TextArea
                  rows={Math.min(8, Math.max(3, block.bullets.length + 1))}
                  value={block.bullets.join('\n')}
                  onChange={(e) =>
                    onBlockChange(index, {
                      bullets: e.target.value.split('\n').map((s) => s.slice(0, 600)),
                    })
                  }
                  onBlur={(e) =>
                    onBlockChange(index, {
                      bullets: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean),
                    })
                  }
                />
              </Field>
            ) : null}
            <Field label="Skills" hint="comma-separated">
              <TextInput
                // Edited as text and split on blur, so typing a comma or a
                // space is not fought by the re-render.
                defaultValue={block.skills.join(', ')}
                onBlur={(e) =>
                  onBlockChange(index, {
                    skills: e.target.value
                      .split(',')
                      .map((s) => s.trim().slice(0, 60))
                      .filter(Boolean),
                  })
                }
              />
            </Field>
          </div>
        ))}
      </div>
    </div>
  );
}
