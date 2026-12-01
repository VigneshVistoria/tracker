import { Html, Head, Main, NextScript } from 'next/document';
import { THEME_INIT_SCRIPT } from '../lib/theme';
import { NEW_UI } from '../lib/featureFlags';

export default function Document() {
  return (
    // NEW_UI: set on the server-rendered <html>, so the indigo tokens
    // apply from first paint (no flash of the old theme).
    <Html lang="en" {...(NEW_UI ? { 'data-ui': 'indigo' } : {})}>
      <Head>
        {/* No external font stylesheet: Inter and Plus Jakarta Sans are
            self-hosted via next/font/local in _app.js (2026-10-06). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
