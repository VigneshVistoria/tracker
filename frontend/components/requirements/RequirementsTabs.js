import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import styles from '../../styles/issues.module.css';
import { apiFetch } from '../../lib/api';

// "Import" tab (2026-12-01): PM, Admin or BA ([CC-021b]) while the
// requirementsImport switch is on. Asked once per page load.
let canImportOnce = null;
function loadCanImport() {
  if (!canImportOnce) canImportOnce = apiFetch('/requirements/me').then((r) => !!r.canImport).catch(() => ((canImportOnce = null), false));
  return canImportOnce;
}
export function resetCanImport() {
  canImportOnce = null;
}

// Tabs across the Requirements pages. Map / Unmapped tickets are PM/Admin
// only (the backend refuses everyone else anyway).
export default function RequirementsTabs({ srsId, canLinkTickets }) {
  const { pathname } = useRouter();
  const [canImport, setCanImport] = useState(false);
  useEffect(() => {
    let live = true;
    loadCanImport().then((v) => live && setCanImport(v));
    return () => {
      live = false;
    };
  }, []);
  const q = srsId ? `?srs=${srsId}` : '';
  const tabs = [
    { href: '/requirements', label: 'Tree view' },
    { href: '/requirements/editor', label: 'SRS editor' },
    ...(canLinkTickets
      ? [
          { href: '/requirements/map', label: 'Map tickets' },
          { href: '/requirements/unmapped', label: 'Unmapped tickets' },
        ]
      : []),
    { href: '/requirements/client-items', label: 'Client items' },
    ...(canImport ? [{ href: '/requirements/import', label: 'Import' }] : []),
  ];
  return (
    <nav className={styles.tabs} aria-label="Requirements">
      {tabs.map((t) => (
        <Link key={t.href} href={`${t.href}${q}`} className={`${styles.tab} ${pathname === t.href ? styles.tabActive : ''}`} aria-current={pathname === t.href ? 'page' : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
