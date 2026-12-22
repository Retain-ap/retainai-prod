import React from "react";
import { VisitAxis, VisitRow, VisitRuler } from "../components/VisitLine";
import { visitLineItem } from "../lostRevenueScan";
import { cad } from "../scanHandoff";
import { plural, shortDay } from "../visitState";
import "./ScanLines.css";

// How many days the scale covers: enough to show the last visit and the one
// before it for everyone on a short list, or most of a long one, within what
// stays readable.
function daysToShow(clients) {
  const reach = clients.map((client) => client.daysSinceLast + client.intervalDays).sort((a, b) => a - b);
  const share = reach.length > 6 ? 0.75 : 1;
  return Math.max(150, Math.min(400, (reach[Math.floor((reach.length - 1) * share)] || 0) + 14));
}

function rhythm(client) {
  const gap = plural(client.intervalDays, "day");
  if (!client.rhythmFromOwnVisits) return `${gap} assumed*`;
  return client.visits === 2 ? `${gap} apart` : `usually every ${gap}`;
}

/**
 * Lapsed clients from a scan, each on their visit line.
 * drawing  the late bars grow out to Today, once, when a result arrives
 * dates    writes the dates over the marks instead of on hover
 * worth    shows each client's estimated value a year
 */
export default function ScanLines({ clients, today, labelledBy, drawing = false, dates = false, worth = true }) {
  const days = daysToShow(clients);
  return (
    <VisitAxis
      ruler={false}
      className={`scan-lines${worth ? "" : " no-worth"}${dates ? " with-dates" : ""}${drawing ? " is-drawing" : ""}`}
      style={{ "--fit": days }}
    >
      <VisitRuler today={today} days={days + 31} ahead={-10} />
      <div className="va-section">
        <ul aria-labelledby={labelledBy}>
          {clients.map((client, index) => {
            const visits = plural(client.visits, "visit");
            return <VisitRow
              key={`${client.name}-${index}`}
              className={client.overdueDays > days ? "is-beyond" : ""}
              name={client.name}
              detail={<><span className="scan-visits">{visits}, </span>last {shortDay(client.lastVisit, today)}, <span className="scan-rhythm">{rhythm(client)}</span></>}
              item={visitLineItem(client)}
              today={today}
              style={{ "--row": Math.min(index, 6) }}
              actions={<>
                {worth && <span className="scan-worth"><b>{cad(client.yearlyValue)}</b> a year</span>}
                {/* On a phone the count stands here, so the line under the name stays short. */}
                <span className="scan-visits-aside">{visits}</span>
              </>}
            />;
          })}
        </ul>
      </div>
    </VisitAxis>
  );
}
