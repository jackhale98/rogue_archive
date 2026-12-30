import { useEffect, useId, useRef, useState } from 'react';
import { promptInstall, quietInstallNotice, useInstallNotice, type InstallWay } from '../../app/install.ts';

function ShareIcon() {
  return (
    <svg className="install-icon" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <path
        d="M10 12.5V2.2M6.6 5.2 10 1.8l3.4 3.4M7 8H4.5v10h11V8H13"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** How to add the site to the Home Screen by hand, and what that means for saves made here. */
function InstallSteps({ way, onClose }: { way: 'apple' | 'menu'; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    heading.current?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="site-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // Beside the dialog: its padding belongs to the child.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="site-dialog__body">
        {/* Focused first: the focus on "Done" would open a tall dialog at its end. */}
        <h2 id={titleId} ref={heading} tabIndex={-1}>
          Add to your Home Screen
        </h2>
        {way === 'apple' ? (
          <>
            <ol>
              <li>
                Tap <strong>Share</strong> <ShareIcon /> in your browser. If you don't see it, it is in the
                menu beside the address.
              </li>
              <li>
                Choose <strong>Add to Home Screen</strong>. It can be further down the list.
              </li>
              <li>
                Leave <strong>Open as Web App</strong> on, if you see it, and tap <strong>Add</strong>.
              </li>
              <li>Open it from your Home Screen, and download and play your games there.</li>
            </ol>
            <h3>Already playing here?</h3>
            <p>
              The app on your Home Screen starts empty: saves and downloads made in this browser stay in this
              browser. To take a game along, open it here and choose <strong>Export saves</strong> in its
              menu. Then open it in the app and choose <strong>Import saves…</strong>
            </p>
            <p className="muted">
              No Add to Home Screen in the list? Open this page in Safari and try there.
            </p>
          </>
        ) : (
          <ol>
            <li>Open your browser's menu.</li>
            <li>
              Choose <strong>Add to Home screen</strong> or <strong>Install</strong>, and confirm.
            </li>
            <li>Open Rogue Archive from your home screen.</li>
          </ol>
        )}
        <button type="button" className="button button--primary" onClick={onClose}>
          Done
        </button>
      </div>
    </dialog>
  );
}

/** The button for it: the browser's own dialog where there is one, otherwise the steps. */
export function InstallButton({ way, onDone }: { way: InstallWay; onDone?(): void }) {
  const [steps, setSteps] = useState(false);
  return (
    <>
      <button
        type="button"
        className="button button--primary"
        onClick={() => {
          if (way === 'prompt') void promptInstall().then(() => onDone?.());
          else setSteps(true);
        }}
      >
        {way === 'prompt' ? 'Install' : 'Show me how'}
      </button>
      {steps && way !== 'prompt' ? (
        <InstallSteps
          way={way}
          onClose={() => {
            setSteps(false);
            onDone?.();
          }}
        />
      ) : null}
    </>
  );
}

/** On phones and tablets, in the browser: why the Home Screen is the better place to play from. */
export function InstallNotice() {
  const way = useInstallNotice();
  if (!way) return null;
  return (
    <aside className="install-notice" aria-labelledby="install-title">
      <div className="install-notice__text">
        <h2 id="install-title">Add this site to your Home Screen</h2>
        <p>
          {way === 'apple'
            ? 'As an app it keeps your saves and plays downloaded games offline. A browser can delete both after a week without a visit.'
            : 'As an app it opens full screen, plays downloaded games offline, and your browser is less likely to clear your saves.'}
        </p>
      </div>
      <div className="install-notice__actions">
        <InstallButton way={way} onDone={quietInstallNotice} />
        <button type="button" className="button button--quiet" onClick={quietInstallNotice}>
          Not now
        </button>
      </div>
    </aside>
  );
}
