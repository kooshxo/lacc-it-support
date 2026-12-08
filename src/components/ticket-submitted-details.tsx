import type { Ticket } from "@/lib/domain/models";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const sectionLabels = {
  contact: "Contact information",
  location: "Location",
  request: "Request details",
  other: "Other submitted information",
} as const;

export function TicketSubmittedDetails(_props: { ticket: Ticket }) {
  const { ticket } = _props;
  const fields =
    ticket.submittedFields ??
    [
      { label: "Full name", value: ticket.requesterName, section: "contact" as const },
      { label: "Work email", value: ticket.requesterEmail, section: "contact" as const, link: "mailto" as const },
      { label: "Department", value: ticket.departmentUid, section: "location" as const },
      { label: "Location", value: ticket.locationUid, section: "location" as const },
      { label: "Category", value: ticket.category, section: "request" as const },
      {
        label: "Who is affected",
        value: { ONE: "Only me", SEVERAL: "Several people", MANY: "Most or all staff" }[ticket.impact],
        section: "request" as const,
      },
      { label: "Work blocked", value: ticket.workBlocked ? "Yes" : "No", section: "request" as const },
      {
        label: "Temporary workaround available",
        value: ticket.workaroundAvailable ? "Yes" : "No",
        section: "request" as const,
      },
      { label: "Device or asset tag", value: ticket.assetUid, section: "other" as const },
    ].filter(({ value }) => value.trim());

  const groups = (Object.keys(sectionLabels) as Array<keyof typeof sectionLabels>)
    .map((section) => ({ section, fields: fields.filter((field) => field.section === section) }))
    .filter(({ fields: values }) => values.length > 0);

  if (!groups.length) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Submitted information</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5 sm:grid-cols-2">
        {groups.map(({ section, fields: values }) => (
          <section key={section} className="min-w-0">
            <h3 className="text-sm font-semibold">{sectionLabels[section]}</h3>
            <dl className="mt-3 grid gap-3 text-sm">
              {values.map(({ label, value, link }) => (
                <div key={label} className="min-w-0">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="mt-1 break-words font-medium">
                    {link === "tel" ? (
                      <a className="underline-offset-2 hover:underline" href={`tel:${value.replace(/[^+\d]/g, "")}`}>
                        {value}
                      </a>
                    ) : link === "mailto" ? (
                      <a className="underline-offset-2 hover:underline" href={`mailto:${value}`}>
                        {value}
                      </a>
                    ) : (
                      value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
