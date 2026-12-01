import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import { apiFetch } from '../../lib/api';

// [CC-022] "My stories" link on My work - only for a developer while
// dev_story_view is on for one of the projects. Asked once per page load.
let once = null;
function loadMyStories() {
  if (!once) once = apiFetch('/requirements/story-view/me').then((r) => !!(r.on && r.myStories)).catch(() => ((once = null), false));
  return once;
}

export default function MyStoriesLink({ className, style }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let live = true;
    loadMyStories().then((v) => live && setShow(v));
    return () => {
      live = false;
    };
  }, []);
  if (!show) return null;
  return (
    <Link href="/my-stories" className={className} style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ds-space-1)', ...style }}>
      <BookOpen size={16} aria-hidden="true" />
      My stories
    </Link>
  );
}
