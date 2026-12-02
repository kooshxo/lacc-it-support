export function onboardingAutomationEmployee(
  request: { first_name: string; last_name: string; main_contact_email: string },
  provisioning: { samAccountName: string; department: string; title: string },
) {
  const givenName = request.first_name.trim();
  const surname = request.last_name.trim();
  const email = request.main_contact_email.trim().toLowerCase();
  return {
    givenName,
    surname,
    displayName: `${givenName} ${surname}`,
    samAccountName: provisioning.samAccountName.trim(),
    userPrincipalName: email,
    email,
    department: provisioning.department.trim(),
    title: provisioning.title.trim(),
  };
}
