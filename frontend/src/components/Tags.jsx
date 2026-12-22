import React, { useId, useRef, useState } from "react";
import "./Tags.css";

/**
 * Choose the tags a client has, or write a new one. Each tag is a switch: it
 * can be pressed again to take it off.
 */
export default function Tags({ tags = [], selected = [], onChange, label = "Tags", placeholder = "No tags yet." }) {
  const id = useId();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const opener = useRef(null);
  // A tag this client already has is offered even if the list doesn't know it.
  const options = [...new Set([...tags, ...selected])];

  const toggle = (tag) => onChange?.(selected.includes(tag) ? selected.filter((item) => item !== tag) : [...selected, tag]);
  const close = () => {
    setAdding(false);
    setText("");
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  };
  const add = () => {
    const name = text.trim();
    if (!name) return;
    const known = options.find((tag) => String(tag).toLowerCase() === name.toLowerCase()) || name;
    if (!selected.includes(known)) onChange?.([...selected, known]);
    close();
  };

  return (
    <div className="tags" role="group" aria-labelledby={id}>
      <span id={id} className="ui-label">{label}</span>
      {options.length ? (
        <div className="tags-options">
          {options.map((tag) => (
            <button key={tag} type="button" className="tag-option" aria-pressed={selected.includes(tag)} onClick={() => toggle(tag)}>
              {tag}
            </button>
          ))}
        </div>
      ) : <p className="ui-hint">{placeholder}</p>}
      {adding ? (
        <div className="tags-new">
          <input
            className="product-input"
            aria-label="New tag"
            placeholder="New tag"
            maxLength={40}
            autoFocus
            autoComplete="off"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // Inside a form and a dialog: neither should act on these keys.
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close();
              }
            }}
          />
          <button type="button" className="product-button" onClick={add} disabled={!text.trim()}>Add tag</button>
        </div>
      ) : onChange ? (
        <button type="button" ref={opener} className="ui-link" onClick={() => setAdding(true)}>New tag</button>
      ) : null}
    </div>
  );
}
