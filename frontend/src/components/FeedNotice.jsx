import React from "react";

export function unavailable(feed) {
  return Boolean(feed && (feed.loading || feed.error) && !feed.updated && !feed.cached);
}

function Notice({ feed, name }) {
  // Something is already on screen: refresh it quietly, without a line that
  // pushes the page down and back up again.
  if (feed?.loading && !unavailable(feed)) return null;
  if (feed?.loading) return <p role="status" className="ui-loading">Loading {name}…</p>;
  if (!feed?.error) return null;
  return (
    <div role="alert" className="ui-notice bad">
      <span>
        Could not refresh {name}.{" "}
        {feed.updated ? <span>Last updated {new Date(feed.updated).toLocaleString()}.</span>
          : feed.cached ? <span>Showing a saved copy.</span> : null}
      </span>
      <button type="button" className="product-button" onClick={feed.reload}>Try again</button>
    </div>
  );
}

export default function FeedNotice({ clientFeed, appointmentFeed }) {
  return <>
    <Notice feed={clientFeed} name="clients" />
    <Notice feed={appointmentFeed} name="appointments" />
  </>;
}
