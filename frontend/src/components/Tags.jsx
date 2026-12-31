import React from "react";
import "./Tags.css";

export default function Tags({
  tags = [],
  selected = [],
  onChange,
  placeholder = "Select tags...",
}) {
  // Toggle tag in/out of selected list
  const handleTagClick = (tag) => {
    if (!onChange) return;
    if (selected.includes(tag)) {
      onChange(selected.filter((t) => t !== tag));
    } else {
      onChange([...selected, tag]);
    }
  };

  return (
    <div className="tags-wrap">
      {tags.length === 0 && (
        <span style={{ color: "#888", fontStyle: "italic" }}>{placeholder}</span>
      )}
      {tags.map((tag) => (
        <button
          type="button"
          key={tag}
          aria-pressed={selected.includes(tag)}
          className={`tag-chip${selected.includes(tag) ? " selected" : ""}`}
          onClick={() => handleTagClick(tag)}
        >
          {tag}
          {selected.includes(tag) && (
            <span aria-hidden="true" style={{ marginLeft: 6, fontWeight: "bold" }}>×</span>
          )}
        </button>
      ))}
    </div>
  );
}
