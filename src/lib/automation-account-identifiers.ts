function normalizeNamePart(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export function suggestAutomationAccountIdentifiers(givenName: string, surname: string, upnSuffix: string) {
  const firstInitial = normalizeNamePart(givenName).slice(0, 1);
  const firstSurname = normalizeNamePart(surname.trim().split(/\s+/)[0] ?? "");
  const localPart = `${firstInitial}${firstSurname}`;
  const samAccountName = `${firstSurname}${firstInitial}`.slice(0, 20);
  const suffix = upnSuffix.trim().toLowerCase();

  return {
    samAccountName,
    email: localPart ? `${localPart}@thelatincenter.org` : "",
    userPrincipalName: localPart && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(suffix) ? `${localPart}@${suffix}` : "",
  };
}
