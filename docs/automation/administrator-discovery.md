# Read-only integration discovery

Run this procedure as an authorized administrator through the existing LACCDC03 route. Do not connect directly from a workstation to LACC04. Open the approved Windows PowerShell session on LACCDC03 first, then run the LACC04 host query from that session. This procedure reads configuration only; it does not create accounts, change permissions, test mailbox writes, write cardholder records, or print badges.

Do not return passwords, access tokens, license keys, private keys, employee records, photographs, or database contents. Return only the requested versions, non-secret settings, API/license availability, and lab details.

## 1. Worker and Active Directory

From the approved Windows management session, record the LACC04 operating system, PowerShell version, ActiveDirectory module version, worker release, service identity, and Simulation setting. Do not read or copy the worker token, DPAPI files, SQLite database, or employee records.

```powershell
$credentialUser = Read-Host 'Authorized DOMAIN\User for LACC04'
$credentialPassword = Read-Host 'Password for the authorized LACC04 read-only session' -AsSecureString
$credential = [pscredential]::new($credentialUser, $credentialPassword)

Invoke-Command -ComputerName LACC04 -Credential $credential -Authentication Kerberos -ScriptBlock {
    $service = Get-CimInstance Win32_Service -Filter "Name='LaccAutomationWorker'"
    $state = Get-Content -LiteralPath "$env:ProgramData\LACC.Automation\installation.json" -Raw | ConvertFrom-Json
    $settings = Get-Content -LiteralPath $state.settings -Raw | ConvertFrom-Json
    [pscustomobject]@{
        Computer = $env:COMPUTERNAME
        Windows = (Get-CimInstance Win32_OperatingSystem).Caption
        WindowsVersion = (Get-CimInstance Win32_OperatingSystem).Version
        PowerShell = $PSVersionTable.PSVersion.ToString()
        ActiveDirectoryModule = (Get-Module ActiveDirectory -ListAvailable | Sort-Object Version -Descending | Select-Object -First 1).Version.ToString()
        WorkerVersion = $state.current | Split-Path -Leaf
        ServiceState = $service.State
        ServiceIdentity = $service.StartName
        ExecutionMode = $settings.Provisioning.Mode
        BrokerHost = ([uri]$settings.AUTOMATION_BROKER_URL).DnsSafeHost
    }
}
```

Use a read-only AD session through LACCDC03 to report the DNS and NetBIOS domains, forest UPN suffixes, domain/forest functional levels, approved lab OU, and the gMSA allowed to retrieve its password on LACC04. Do not list ordinary users or group memberships.

```powershell
Import-Module ActiveDirectory
$domain = Get-ADDomain -Server LACCDC03
$forest = Get-ADForest -Server LACCDC03
[pscustomobject]@{
    DnsRoot = $domain.DNSRoot
    NetBIOSName = $domain.NetBIOSName
    DomainMode = $domain.DomainMode
    ForestRoot = $forest.RootDomain
    ForestMode = $forest.ForestMode
    UpnSuffixes = @($forest.UPNSuffixes)
}
Get-ADOrganizationalUnit -Filter 'Name -eq "Automation-Lab"' -Server LACCDC03 |
    Select-Object Name, DistinguishedName
Get-ADServiceAccount -Identity LACCAutomation -Server LACCDC03 `
    -Properties PrincipalsAllowedToRetrieveManagedPassword |
    Select-Object Name, SamAccountName, PrincipalsAllowedToRetrieveManagedPassword
```

Verify the exact LACC04 service account, the approved lab OU, and the effective create-user ACE by reading that OU’s ACL. Use `Grant-LaccAutomationOuCreateUser.ps1 -WhatIf` only for a review. Do not use `-Apply`, add groups, or grant rights during discovery. Confirm which attributes and groups are approved for the first disposable test account.

The account-name example in the application suggests `first-surname + first-initial`; the existing AD write path rejects collisions rather than renaming a payload after approval. Confirm the rule and collision procedure with the directory owner. The automation form does not ask for an employee ID.

## 2. Exchange

Ask the Exchange owner for the current management URI and run this from a host with the approved Kerberos route. Use an approved account with read-only Exchange access. If credentials must be entered, collect them only with `Read-Host -AsSecureString`; do not use `Get-Credential`, put credentials in command arguments, or print them.

```powershell
$exchangeUri = [uri](Read-Host 'Verified Exchange /PowerShell/ URI')
if ($exchangeUri.Scheme -ne 'https' -or $exchangeUri.AbsolutePath -ne '/PowerShell/' -or $exchangeUri.UserInfo) {
    throw 'Use the verified HTTPS Exchange /PowerShell/ URI without credentials.'
}
$exchangeUser = Read-Host 'Authorized Exchange read-only DOMAIN\User'
$exchangePassword = Read-Host 'Exchange password' -AsSecureString
$exchangeCredential = [pscredential]::new($exchangeUser, $exchangePassword)
$session = New-PSSession -ConfigurationName Microsoft.Exchange -ConnectionUri $exchangeUri `
    -Authentication Kerberos -Credential $exchangeCredential -ErrorAction Stop
try {
    Import-PSSession $session -CommandName Get-ExchangeServer, Get-MailboxDatabase, Get-ManagementRoleAssignment `
        -DisableNameChecking -ErrorAction Stop | Out-Null
    Get-ExchangeServer | Select-Object Name, Edition, AdminDisplayVersion
    Get-MailboxDatabase | Select-Object Name, Server, Mounted, IsExcludedFromProvisioning
    Get-ManagementRoleAssignment -RoleAssignee 'LACCExchangeSvc' |
        Select-Object Name, Role, RecipientWriteScope, CustomRecipientWriteScope, ConfigWriteScope
}
finally {
    if ($session) { Remove-PSSession $session }
}
```

Report the exact product/build, whether it remains supported, the mailbox database intended for a disposable lab recipient, whether that database is excluded from normal provisioning, and the effective scope of `LACCExchangeSvc`. Do not migrate Exchange as part of this software work. Microsoft ended Exchange 2016 and 2019 support on October 14, 2025; a reported historical build is not current-state evidence.

## 3. ID Flow and badge process

On the approved ID Flow workstation, report the installed product version and edition from **Help → About**, the licensed integration features, database provider and location type (local/remote; no path or contents), whether a separate disposable database copy exists, whether CLI/batch printing is licensed, and whether unattended execution is supported. Do not read employee rows, photos, card numbers, database contents, or license keys. Do not run the print command or select an office printer.

From an approved PowerShell session on that workstation, file versions can be read without opening employee data:

```powershell
$idFlowDirectory = Read-Host 'ID Flow program directory'
Get-ChildItem -LiteralPath $idFlowDirectory -File -Filter '*.exe' |
    Select-Object Name, @{Name='ProductVersion'; Expression={$_.VersionInfo.ProductVersion}}
```

For an isolated copy only, confirm which supported interface creates records, how the database assigns its primary key, photo format and storage, CLI arguments, exit/log semantics, and how an uncertain print is reconciled. Never infer a new key with `MAX(ID)+1` or retry a print whose result is unknown.

## 4. Feenics / Acre Keep

Confirm whether Feenics Keep is installed, its tenant region, API entitlement, supported API version, approved test instance, available service-account/scoped authorization, and the allowed cardholder/card-assignment fields. Do not return credentials or tokens. If the owner authorizes the documented public system-information endpoint for the tenant region, a read-only `GET /api/sysinfo` reports the API version; it does not prove tenant entitlements or write scope. Do not authenticate or submit changes during discovery.

The public Acre API documents card assignment and bearer authentication. A future adapter can use the existing .NET worker’s HTTPS client; confirm tenant support, access scopes, and test-instance availability first.

## 5. C4K / CA4K product confirmation

Confirm the exact manufacturer and product name. If it is NAPCO Continental Access CardAccess 4K (CA4K), report the installed CA4K version, API-enabled license status (yes/no only), installed REST API version, API host and port, authentication model, approved test system, and supported cardholder, credential, and access-level operations. Do not return license keys, tokens, or live access-system data. Do not probe the API or make changes during discovery.

NAPCO documents a licensed REST API from CA4K v1.1.35. Confirm it is installed and supported in the actual environment before choosing it. If “C4K” refers to another product, report its exact name/version and vendor integration guide instead.

## 6. One response for integration planning

Return one short report containing:

- Confirmed Windows, AD, Exchange, ID Flow, Feenics, and CA4K versions and editions.
- Which products are actually installed and in scope; identify one authoritative owner for access-cardholder state.
- API/SDK/CLI availability, license state as yes/no, supported auth method, network route, and a disposable lab target for each required system.
- Approved OU, mailbox database, service identities, existing effective rights, account naming/UPN conventions, and account activation/password-delivery process.
- The approved department list and Exchange defaults, if technicians should select from predefined options.
- Current approved SCP and PowerShell remoting command patterns using host aliases only; do not include credentials or secret values.

Do not approve any new permissions or test writes in this report. Separate authorization is required before a real AD/Exchange write, vendor-system write, print, or Production configuration change.
