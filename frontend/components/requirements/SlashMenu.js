import { useEffect, useId, useRef, useState } from 'react';
import { filterSlash, SLASH_ITEMS } from '../../lib/srsEditor';
import styles from '../../styles/srsEditor.module.css';

// The "/" menu of the SRS editor (Requirements Stage 3): Requirement, Text,
// Table, Subsection. A combobox: type to filter, arrows to move, Enter to
// choose, Escape to close. `items` narrows the choices (e.g. no Table
// outside a text block).
export default function SlashMenu({ onChoose, onClose, items = SLASH_ITEMS, label = 'Add to this section' }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const listId = useId();
  const shown = filterSlash(query, items);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    setActive(0);
  }, [query]);

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (shown.length ? (a + 1) % shown.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (shown.length ? (a - 1 + shown.length) % shown.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown[active]) onChoose(shown[active].key);
    } else if (e.key === 'Escape' || (e.key === 'Backspace' && !query)) {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className={styles.slashMenu}>
      <input
        ref={inputRef}
        className={styles.slashInput}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={(e) => {
          if (!e.currentTarget.parentElement.contains(e.relatedTarget)) onClose();
        }}
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={shown[active] ? `${listId}-${shown[active].key}` : undefined}
        aria-label={label}
        placeholder="/ Type to filter"
      />
      <ul id={listId} role="listbox" className={styles.slashList} aria-label={label}>
        {shown.map((item, i) => (
          <li
            key={item.key}
            id={`${listId}-${item.key}`}
            role="option"
            aria-selected={i === active}
            className={`${styles.slashItem} ${i === active ? styles.slashItemActive : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChoose(item.key)}
            onMouseEnter={() => setActive(i)}
          >
            <b>{item.label}</b>
            <span>{item.hint}</span>
          </li>
        ))}
        {!shown.length && <li className={styles.slashEmpty}>Nothing matches</li>}
      </ul>
    </div>
  );
}
