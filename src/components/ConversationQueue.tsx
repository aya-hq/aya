import type { Dispatch, SetStateAction } from 'react';
import type { GuiAttachment as Attachment } from '../../shared/gui-actions.cjs';

export interface QuestionAnswer { messageId: string; answers: Record<string, string> }
export interface QueuedMessage { id: string; text: string; attachments: Attachment[]; questionAnswer?: QuestionAnswer; /** When the user wrote it (epoch ms): it answers only a question asked before. */ at?: number }

/** The messages waiting for the running turn to end: each can be edited, steered into the turn, moved up or removed.
 *  A paused queue (after a stop or a usage limit) waits for Resume. */
export function ConversationQueue({ queue, setQueue, held, onResume, busy, pendingId, canSteer, steerPending, onSteer, needsReattachment }: {
  queue: QueuedMessage[];
  setQueue: Dispatch<SetStateAction<QueuedMessage[]>>;
  held: boolean;
  onResume: () => void;
  busy: boolean;
  /** The queued message being sent now; every control waits for it. */
  pendingId: string | null;
  canSteer: boolean;
  steerPending: boolean;
  onSteer: (item: QueuedMessage) => void;
  needsReattachment: (item: Attachment) => boolean;
}) {
  if (!queue.length) return null;
  const sending = !!pendingId;
  return <div className="aya-gui-queue">
    <div><strong>{held ? 'Queue paused' : 'Up next'} <small>{queue.length}</small></strong>{held && <button type="button" disabled={busy || sending} onClick={onResume}>Resume queue</button>}</div>
    {queue.map((item, index) => {
      const reattach = item.attachments.some(needsReattachment);
      return <div className="aya-gui-queued" key={item.id}>
        <textarea aria-label={`Queued message ${index + 1}`} value={item.text} disabled={sending} readOnly={!!item.questionAnswer}
          title={item.questionAnswer ? 'Remove this answer from the queue to edit it in the question.' : undefined}
          onChange={e => setQueue(old => old.map(q => q.id === item.id ? { ...q, text: e.target.value } : q))} />
        <div>
          {item.id === pendingId && <small role="status">Sending…</small>}
          {item.attachments.length > 0 && <small title={reattach ? 'Remove this queued message and reattach its files before sending.' : undefined}>
            {item.attachments.map(a => needsReattachment(a) ? `${a.name} (reattach)` : a.name).join(', ')}{reattach && ' · Remove this message and add its files again.'}
          </small>}
          {busy && canSteer && !item.attachments.length && <button type="button" disabled={steerPending || sending || !item.text.trim()}
            title={steerPending ? 'Sending steer…' : 'Send into the running turn'} onClick={() => onSteer(item)}>{steerPending ? 'Sending…' : 'Steer ↗'}</button>}
          {index > 0 && <button type="button" disabled={sending} aria-label={`Move queued message ${index + 1} up`}
            onClick={() => setQueue(old => { const next = [...old]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })}>↑</button>}
          <button type="button" disabled={sending} aria-label={`Remove queued message ${index + 1}`} onClick={() => setQueue(old => old.filter(q => q.id !== item.id))}>×</button>
        </div>
      </div>;
    })}
  </div>;
}
