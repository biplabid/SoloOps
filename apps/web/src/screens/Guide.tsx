import { useState } from 'react';
import { Icon } from '../components/ui/index.tsx';

/**
 * The SoloOps Field Manual, shown inside the shell.
 *
 * The manual is a standalone static page (apps/web/public/manual/) so the same
 * file can also be published as a Claude artifact. It is framed here rather
 * than rebuilt in React so there is exactly one copy to keep current. The API
 * allows same-origin framing (frame-ancestors 'self') for this reason.
 */
const MANUAL_URL = '/manual/index.html';

export function Guide() {
  const [loaded, setLoaded] = useState(false);

  return (
    <div className="flex flex-col gap-space-sm">
      <div className="flex items-center justify-between gap-space-sm">
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          Step-by-step workflows for every screen. Press <kbd className="font-mono">/</kbd> inside the
          manual to search.
        </p>
        <a
          href={MANUAL_URL}
          target="_blank"
          rel="noreferrer"
          className="flex shrink-0 items-center gap-1 rounded-lg px-space-sm h-8 font-label-ui text-label-ui text-primary hover:bg-surface-container-low"
        >
          <Icon name="open_in_new" size={16} />
          <span className="hidden sm:inline">Open in new tab</span>
        </a>
      </div>

      <div className="relative overflow-hidden rounded-xl border border-outline-variant/60 bg-surface shadow-card">
        {!loaded ? (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-on-surface-variant">
            Loading the manual…
          </div>
        ) : null}
        <iframe
          src={MANUAL_URL}
          title="SoloOps Field Manual"
          onLoad={() => setLoaded(true)}
          // Fills the viewport below the sticky header, minus the mobile tab bar.
          className="block w-full h-[calc(100dvh-11rem)] md:h-[calc(100dvh-9rem)] border-0"
        />
      </div>
    </div>
  );
}
