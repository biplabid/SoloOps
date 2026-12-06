import { useState } from 'react';
import type { PlannerCategory, Task, TimeBlock } from '@soloops/shared';
import { api } from '../lib/api';
import { isoDate } from '../lib/format';
import { CATEGORIES, CATEGORY } from '../lib/meta';
import { useAction, useJobs } from '../lib/queries';
import { Button, Field, Input, Select, Sheet, Textarea, Toggle } from '../ui/kit';

function localDateTime(date: string, time: string): string {
  return new Date(`${date}T${time}`).toISOString();
}

export function BlockForm({ open, onClose, date, block }: { open: boolean; onClose: () => void; date?: string; block?: TimeBlock | null }) {
  const editing = !!block;
  const start = block ? new Date(block.startsAt) : null;
  const end = block ? new Date(block.endsAt) : null;
  const hm = (d: Date | null, fallback: string) =>
    d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : fallback;
  const jobs = useJobs();

  const [f, setF] = useState({
    title: block?.title ?? '',
    category: block?.category ?? ('client_delivery' as PlannerCategory),
    date: start ? isoDate(start) : date ?? isoDate(),
    from: hm(start, '09:00'),
    to: hm(end, '10:00'),
    billable: block?.billable ?? false,
    jobId: block?.jobId ?? '',
    note: block?.note ?? '',
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = useAction(
    (p: Record<string, unknown>) => (editing ? api.patch(`/planner/blocks/${block!.id}`, p) : api.post('/planner/blocks', p)),
    { invalidate: [['planner']], success: editing ? 'Block updated' : 'Block scheduled' },
  );
  const remove = useAction(() => api.del(`/planner/blocks/${block!.id}`), { invalidate: [['planner']], success: 'Block removed' });

  const valid = f.title.trim() && f.to > f.from;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={editing ? 'Edit time block' : 'New time block'}
      footer={
        <>
          {editing && (
            <Button variant="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: onClose })}>
              Delete
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!valid}
            busy={save.isPending}
            onClick={() =>
              save.mutate(
                {
                  title: f.title.trim(),
                  category: f.category,
                  startsAt: localDateTime(f.date, f.from),
                  endsAt: localDateTime(f.date, f.to),
                  billable: f.billable,
                  jobId: f.jobId || null,
                  note: f.note.trim() || null,
                },
                { onSuccess: onClose },
              )
            }
          >
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title" className="col-span-2">
          <Input autoFocus value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Acme: GraphQL federation sprint" />
        </Field>
        <Field label="Category" className="col-span-2">
          <div className="grid grid-cols-2 gap-1.5">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                onClick={() => set('category', c)}
                className={`flex items-center gap-2 rounded border px-2 py-1.5 text-left text-[12px] ${f.category === c ? 'border-brand bg-brand-soft text-brand' : 'border-line text-ink-2'}`}
              >
                <span className={`h-2 w-2 rounded-full ${CATEGORY[c].dot}`} />
                {CATEGORY[c].label}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Date" className="col-span-2">
          <Input type="date" value={f.date} onChange={(e) => set('date', e.target.value)} />
        </Field>
        <Field label="From">
          <Input type="time" value={f.from} onChange={(e) => set('from', e.target.value)} />
        </Field>
        <Field label="To">
          <Input type="time" value={f.to} onChange={(e) => set('to', e.target.value)} />
        </Field>
        <div className="col-span-2 flex items-center justify-between rounded-md bg-slate-50 px-3 py-2">
          <span className="text-[13px] text-ink-2">Billable</span>
          <Toggle checked={f.billable} onChange={(v) => set('billable', v)} label="Billable" />
        </div>
        <Field label="Linked opportunity" className="col-span-2">
          <Select value={f.jobId} onChange={(e) => set('jobId', e.target.value)}>
            <option value="">None</option>
            {(jobs.data?.items ?? []).map((j) => (
              <option key={j.id} value={j.id}>
                {j.company} · {j.role}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note" className="col-span-2">
          <Textarea rows={2} value={f.note} onChange={(e) => set('note', e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

export function TaskForm({ open, onClose, task }: { open: boolean; onClose: () => void; task?: Task | null }) {
  const editing = !!task;
  const [f, setF] = useState({
    title: task?.title ?? '',
    category: task?.category ?? ('job_hunt' as PlannerCategory),
    priority: task?.priority ?? 'normal',
    dueOn: task?.dueOn ?? '',
    estimate: task?.estimateMinutes ? String(task.estimateMinutes) : '',
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = useAction(
    (p: Record<string, unknown>) => (editing ? api.patch(`/planner/tasks/${task!.id}`, p) : api.post('/planner/tasks', p)),
    { invalidate: [['planner']], success: editing ? 'Task updated' : 'Task added' },
  );
  const remove = useAction(() => api.del(`/planner/tasks/${task!.id}`), { invalidate: [['planner']], success: 'Task deleted' });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={editing ? 'Edit task' : 'New task'}
      footer={
        <>
          {editing && (
            <Button variant="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: onClose })}>
              Delete
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!f.title.trim()}
            busy={save.isPending}
            onClick={() =>
              save.mutate(
                {
                  title: f.title.trim(),
                  category: f.category,
                  priority: f.priority,
                  dueOn: f.dueOn || null,
                  estimateMinutes: f.estimate ? Number(f.estimate) : null,
                },
                { onSuccess: onClose },
              )
            }
          >
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Task" className="col-span-2">
          <Input autoFocus value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Follow up with Stripe recruiter" />
        </Field>
        <Field label="Category">
          <Select value={f.category} onChange={(e) => set('category', e.target.value as PlannerCategory)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY[c].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority">
          <Select value={f.priority} onChange={(e) => set('priority', e.target.value as typeof f.priority)}>
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </Select>
        </Field>
        <Field label="Due">
          <Input type="date" value={f.dueOn} onChange={(e) => set('dueOn', e.target.value)} />
        </Field>
        <Field label="Estimate (min)">
          <Input type="number" min={0} value={f.estimate} onChange={(e) => set('estimate', e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
