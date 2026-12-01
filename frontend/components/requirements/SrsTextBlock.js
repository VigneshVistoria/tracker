import { useEffect, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { TableKit } from '@tiptap/extension-table';
import { Bold, Italic, Underline as UnderlineIcon, List, ListOrdered, Heading2, Heading3, Table as TableIcon } from 'lucide-react';
import SlashMenu from './SlashMenu';
import { SLASH_ITEMS } from '../../lib/srsEditor';
import rte from '../ui/RichTextEditor.module.css';
import styles from '../../styles/srsEditor.module.css';

function Tool({ onClick, active, label, children, disabled }) {
  return (
    <button
      type="button"
      className={`${rte.toolbarButton} ${active ? rte.toolbarButtonActive : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : !!active}
      title={label}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

// One text block of the SRS editor (Requirements Stage 3): headings, lists
// and basic tables (header row, add/remove rows and columns) - exactly what
// backend/src/requirements/srs-editor.ts sanitizeSrsHtml keeps. Typing "/"
// on an empty line opens the menu: Table goes in here; Requirement, Text and
// Subsection are added after this block by the page (onSlash).
// `resetKey` changes when the page replaces the content (Reload theirs).
export default function SrsTextBlock({ html, readOnly, onChange, onSlash, resetKey, label, autoFocus }) {
  const [slash, setSlash] = useState(false);
  // TipTap keeps the handlers it was created with; read the latest ones.
  const latest = useRef({ onChange, onSlash, readOnly });
  latest.current = { onChange, onSlash, readOnly };
  const editor = useEditor({
    extensions: [
      // StarterKit v3 already has Underline.
      StarterKit.configure({ heading: { levels: [2, 3] }, link: false, code: false, codeBlock: false, blockquote: false, horizontalRule: false, strike: false }),
      Placeholder.configure({ placeholder: 'Write here, or type / for a requirement, table or subsection' }),
      TableKit.configure({ table: { resizable: false } }),
    ],
    content: html || '',
    editable: !readOnly,
    onUpdate: ({ editor: ed }) => latest.current.onChange?.(ed.getHTML()),
    editorProps: {
      attributes: { class: `${rte.editorContent} ${styles.textBody}`, 'aria-label': label, role: 'textbox', 'aria-multiline': 'true' },
      handleKeyDown: (view, event) => {
        if (event.key !== '/' || latest.current.readOnly) return false;
        const { $from, empty } = view.state.selection;
        const node = $from.parent;
        const inTable = [...Array($from.depth + 1).keys()].some((d) => $from.node(d).type.name === 'table');
        if (!empty || node.type.name !== 'paragraph' || node.textContent !== '' || inTable) return false;
        event.preventDefault();
        setSlash(true);
        return true;
      },
    },
    immediatelyRender: false,
  });

  useEffect(() => {
    if (editor) editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  useEffect(() => {
    if (editor && autoFocus && !readOnly) editor.commands.focus('end');
  }, [editor, autoFocus, readOnly]);

  // Replaced from outside (Reload theirs / restore a local draft).
  useEffect(() => {
    if (!editor || resetKey === undefined) return;
    if (editor.getHTML() !== (html || '')) editor.commands.setContent(html || '', { emitUpdate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, editor]);

  if (!editor) return null;
  const chain = () => editor.chain().focus();
  const inTable = editor.isActive('table');

  const choose = (key) => {
    setSlash(false);
    if (key === 'table') chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    else latest.current.onSlash?.(key);
  };

  return (
    <div className={`${rte.wrap} ${styles.textBlock} ${readOnly ? styles.readOnly : ''}`}>
      {!readOnly && (
        <div className={rte.toolbar} role="toolbar" aria-label={`${label}: formatting`}>
          <Tool label="Bold" active={editor.isActive('bold')} onClick={() => chain().toggleBold().run()}>
            <Bold size={15} aria-hidden="true" />
          </Tool>
          <Tool label="Italic" active={editor.isActive('italic')} onClick={() => chain().toggleItalic().run()}>
            <Italic size={15} aria-hidden="true" />
          </Tool>
          <Tool label="Underline" active={editor.isActive('underline')} onClick={() => chain().toggleUnderline().run()}>
            <UnderlineIcon size={15} aria-hidden="true" />
          </Tool>
          <span className={rte.divider} aria-hidden="true" />
          <Tool label="Bullet list" active={editor.isActive('bulletList')} onClick={() => chain().toggleBulletList().run()}>
            <List size={15} aria-hidden="true" />
          </Tool>
          <Tool label="Numbered list" active={editor.isActive('orderedList')} onClick={() => chain().toggleOrderedList().run()}>
            <ListOrdered size={15} aria-hidden="true" />
          </Tool>
          <Tool label="Heading" active={editor.isActive('heading', { level: 2 })} onClick={() => chain().toggleHeading({ level: 2 }).run()}>
            <Heading2 size={15} aria-hidden="true" />
          </Tool>
          <Tool label="Sub-heading" active={editor.isActive('heading', { level: 3 })} onClick={() => chain().toggleHeading({ level: 3 }).run()}>
            <Heading3 size={15} aria-hidden="true" />
          </Tool>
          <span className={rte.divider} aria-hidden="true" />
          {!inTable ? (
            <Tool label="Insert table" onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
              <TableIcon size={15} aria-hidden="true" />
            </Tool>
          ) : (
            <span className={styles.tableTools} role="group" aria-label="Table">
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => chain().addRowAfter().run()}>+ Row</button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => chain().addColumnAfter().run()}>+ Column</button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => chain().deleteRow().run()}>− Row</button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => chain().deleteColumn().run()}>− Column</button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => chain().toggleHeaderRow().run()} aria-pressed={editor.isActive('tableHeader')}>
                Header row
              </button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => chain().deleteTable().run()}>Delete table</button>
            </span>
          )}
        </div>
      )}
      <EditorContent editor={editor} />
      {slash && (
        <SlashMenu
          items={SLASH_ITEMS}
          onChoose={choose}
          onClose={() => {
            setSlash(false);
            editor.commands.focus();
          }}
        />
      )}
    </div>
  );
}
