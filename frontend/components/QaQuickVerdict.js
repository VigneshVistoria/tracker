import { useRef, useState } from 'react';
import Modal from './ui/Modal';
import Button from './ui/Button';
import ReasonHint from './ReasonHint';
import styles from '../styles/issues.module.css';
import { apiFetch } from '../lib/api';
import { useToast } from '../lib/toast';

// CC-016 (26-11-2026): QA's quick verdict on a task waiting in QA (switch
// qa_auto_verdict). Pass = the normal Approve (task moves to Pass); Fail =
// the normal Reject, with what failed (10+ characters) and, on a tracked
// project, the Test failed reason - in the same dialog. The backend
// records the QA round, so D1/Q1/Q2/Q3 get their data.
export const QUICK_FAIL_MIN = 10;
const MAX = 2000;

export default function QaQuickVerdict({ taskId, taskTitle, testFailedReasons = [], onDone, compact = false }) {
  const { showToast } = useToast();
  const [open, setOpen] = useState(null); // 'pass' | 'fail' | null
  const [comment, setComment] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempted, setAttempted] = useState(false);
  const commentRef = useRef(null);
  const needReason = testFailedReasons.length > 0;
  const trimmed = comment.trim();
  const failValid = trimmed.length >= QUICK_FAIL_MIN && trimmed.length <= MAX && (!needReason || !!reason);

  const close = () => {
    if (busy) return;
    setOpen(null);
    setComment('');
    setReason('');
    setError('');
    setAttempted(false);
  };

  const confirm = async () => {
    if (busy) return;
    if (open === 'fail' && !failValid) {
      setAttempted(true);
      commentRef.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = open === 'pass' ? { verdict: 'pass' } : { verdict: 'fail', comment: trimmed, ...(needReason ? { reason } : {}) };
      await apiFetch(`/tasks/${taskId}/qa-quick-verdict`, { method: 'PATCH', body: JSON.stringify(body) });
      showToast(open === 'pass' ? `#${taskId} passed - moved to Pass` : `#${taskId} failed - sent back to the developer`, 'success');
      setBusy(false);
      setOpen(null);
      setComment('');
      setReason('');
      setAttempted(false);
      await onDone?.();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <>
      <span style={{ display: 'inline-flex', gap: 'var(--ds-space-2)', flexWrap: 'wrap' }}>
        <Button variant={compact ? 'secondary' : 'primary'} onClick={() => setOpen('pass')} aria-label={`Pass task #${taskId}`}>
          Pass
        </Button>
        <Button variant="secondary" onClick={() => setOpen('fail')} aria-label={`Fail task #${taskId}`}>
          Fail
        </Button>
      </span>
      {open && (
        <Modal
          open
          onClose={close}
          title={open === 'pass' ? `Pass #${taskId}?` : `Fail #${taskId}`}
          footer={
            <>
              <Button variant="secondary" onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={confirm} loading={busy} aria-disabled={open === 'fail' && !failValid}>
                {open === 'pass' ? 'Record Pass' : 'Record Fail'}
              </Button>
            </>
          }
        >
          {taskTitle && (
            <p className={styles.issueMeta} style={{ marginTop: 0 }}>
              {taskTitle}
            </p>
          )}
          {open === 'pass' ? (
            <p style={{ margin: 0 }}>QA Pass is recorded and the task moves to Pass.</p>
          ) : (
            <>
              <p style={{ marginTop: 0 }}>QA Fail is recorded and the task goes back to the developer.</p>
              {needReason && (
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={`quickFailReason-${taskId}`}>
                    Why the test failed (required)
                  </label>
                  <select
                    id={`quickFailReason-${taskId}`}
                    className={styles.select}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    aria-required="true"
                    aria-invalid={attempted && !reason}
                  >
                    <option value="">Pick one</option>
                    {testFailedReasons.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <label className={styles.label} htmlFor={`quickFailComment-${taskId}`}>
                What failed (required)
              </label>
              <textarea
                id={`quickFailComment-${taskId}`}
                ref={commentRef}
                className={styles.textarea}
                rows={3}
                maxLength={MAX}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                aria-required="true"
                aria-invalid={(comment.length > 0 || attempted) && trimmed.length < QUICK_FAIL_MIN}
                aria-describedby={`quickFailHint-${taskId}`}
                placeholder="e.g. Save button does nothing on the profile page"
              />
              <ReasonHint id={`quickFailHint-${taskId}`} length={trimmed.length} min={QUICK_FAIL_MIN} max={MAX} attempted={attempted} />
            </>
          )}
          {error && (
            <div className={styles.error} role="alert" style={{ marginTop: 'var(--ds-space-3)', marginBottom: 0 }}>
              {error}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
