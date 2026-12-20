import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ApiError, Approval } from './api';

export function Modal({ title, onClose, children, wide }: { title: string; onClose?: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          {onClose && <button className="ghost" onClick={onClose} aria-label="Close">✕</button>}
        </header>
        {children}
      </div>
    </div>
  );
}

/** On-screen number pad for PINs and amounts (touch tills often have no keyboard). */
export function Keypad({ value, onChange, max = 8, dot }: { value: string; onChange: (v: string) => void; max?: number; dot?: boolean }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', dot ? '.' : '', '0', '⌫'];
  return (
    <div className="keypad">
      {keys.map((k, i) =>
        k ? (
          <button key={i} type="button" onClick={() => onChange(k === '⌫' ? value.slice(0, -1) : value.length < max ? value + k : value)}>{k}</button>
        ) : <span key={i} />,
      )}
    </div>
  );
}

// ---------- Toasts ----------

const ToastCtx = createContext<(msg: string, kind?: 'error' | 'ok') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

// ---------- Manager approval ----------

type Ask = (reason: string) => Promise<Approval | null>;
const ApprovalCtx = createContext<Ask>(async () => null);

/**
 * Runs an API action. If the API answers APPROVAL_REQUIRED, asks a manager for their code and PIN
 * on this screen and runs the action again with it.
 */
export function useWithApproval() {
  const ask = useContext(ApprovalCtx);
  return useCallback(async <T,>(run: (approval?: Approval) => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'APPROVAL_REQUIRED') throw e;
      let reason = e.message;
      for (;;) {
        const approval = await ask(reason);
        if (!approval) return null;
        try {
          return await run(approval);
        } catch (e2) {
          if (e2 instanceof ApiError && (e2.code === 'APPROVAL_REQUIRED' || e2.code === 'BAD_CREDENTIALS' || e2.code === 'LOCKED')) {
            reason = e2.message;
            continue;
          }
          throw e2;
        }
      }
    }
  }, [ask]);
}

export function Providers({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ msg: string; kind: string } | null>(null);
  const timer = useRef<number>(undefined);
  const show = useCallback((msg: string, kind: 'error' | 'ok' = 'error') => {
    setToast({ msg, kind });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const [pending, setPending] = useState<{ reason: string; resolve: (a: Approval | null) => void } | null>(null);
  const ask: Ask = useCallback((reason) => new Promise((resolve) => setPending({ reason, resolve })), []);

  return (
    <ToastCtx.Provider value={show}>
      <ApprovalCtx.Provider value={ask}>
        {children}
        {pending && (
          <ApprovalDialog
            reason={pending.reason}
            done={(a) => { pending.resolve(a); setPending(null); }}
          />
        )}
        {toast && <div className={'toast ' + toast.kind} role="status">{toast.msg}</div>}
      </ApprovalCtx.Provider>
    </ToastCtx.Provider>
  );
}

function ApprovalDialog({ reason, done }: { reason: string; done: (a: Approval | null) => void }) {
  const [staffCode, setCode] = useState('');
  const [pin, setPin] = useState('');
  return (
    <Modal title="Manager approval" onClose={() => done(null)}>
      <p className="warn">{reason}</p>
      <form onSubmit={(e) => { e.preventDefault(); if (staffCode && pin.length >= 4) done({ staffCode: staffCode.toUpperCase(), pin }); }}>
        <label>Manager staff code<input id="approval-code" autoFocus value={staffCode} onChange={(e) => setCode(e.target.value)} autoComplete="off" /></label>
        <label>PIN<input id="approval-pin" type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></label>
        <Keypad value={pin} onChange={setPin} max={6} />
        <div className="row end">
          <button type="button" className="ghost" onClick={() => done(null)}>Cancel</button>
          <button className="primary" disabled={!staffCode || pin.length < 4}>Approve</button>
        </div>
      </form>
    </Modal>
  );
}
