const laccDateTimeFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/New_York",
});

export function formatLaccDateTime(value: Date | string | null | undefined) {
  return value ? laccDateTimeFormat.format(new Date(value)) : "—";
}
