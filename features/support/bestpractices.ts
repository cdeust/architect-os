// The answers of architect-os to the OpenSSF Best Practices criteria of the passing and silver levels,
// .bestpractices.json, as features/repository/bestpractices.feature reads them (docs/design/journal/296.md). The reader
// returns the refusals of a text, none when the text is one the repository accepts: every criterion of the two levels
// answered once, Met, Unmet or N/A, with a justification; an Unmet one citing the issue that tracks it; a Met one whose
// criterion asks for a URL giving one; every link into this repository naming a file or folder it tracks.

// The criteria of the passing (level 0) and silver (level 1) levels, neither future nor obsolete, as
// coreinfrastructure/best-practices-badge holds them in criteria/criteria.yml at commit
// ddfff7d4229a53a3259fb2de40fbd43bdad98174. Seven criteria are at both levels.
const PASSING = [
  'description_good',
  'interact',
  'contribution',
  'contribution_requirements',
  'floss_license',
  'floss_license_osi',
  'license_location',
  'documentation_basics',
  'documentation_interface',
  'sites_https',
  'discussion',
  'english',
  'maintained',
  'repo_public',
  'repo_track',
  'repo_interim',
  'repo_distributed',
  'version_unique',
  'version_semver',
  'version_tags',
  'release_notes',
  'release_notes_vulns',
  'report_process',
  'report_tracker',
  'report_responses',
  'enhancement_responses',
  'report_archive',
  'vulnerability_report_process',
  'vulnerability_report_private',
  'vulnerability_report_response',
  'build',
  'build_common_tools',
  'build_floss_tools',
  'test',
  'test_invocation',
  'test_most',
  'test_continuous_integration',
  'test_policy',
  'tests_are_added',
  'tests_documented_added',
  'warnings',
  'warnings_fixed',
  'warnings_strict',
  'know_secure_design',
  'know_common_errors',
  'crypto_published',
  'crypto_call',
  'crypto_floss',
  'crypto_keylength',
  'crypto_working',
  'crypto_weaknesses',
  'crypto_pfs',
  'crypto_password_storage',
  'crypto_random',
  'delivery_mitm',
  'delivery_unsigned',
  'vulnerabilities_fixed_60_days',
  'vulnerabilities_critical_fixed',
  'no_leaked_credentials',
  'static_analysis',
  'static_analysis_common_vulnerabilities',
  'static_analysis_fixed',
  'static_analysis_often',
  'dynamic_analysis',
  'dynamic_analysis_unsafe',
  'dynamic_analysis_enable_assertions',
  'dynamic_analysis_fixed',
] as const;
const SILVER = [
  'achieve_passing',
  'contribution_requirements',
  'dco',
  'governance',
  'code_of_conduct',
  'roles_responsibilities',
  'access_continuity',
  'bus_factor',
  'documentation_roadmap',
  'documentation_architecture',
  'documentation_security',
  'documentation_quick_start',
  'documentation_current',
  'documentation_achievements',
  'accessibility_best_practices',
  'internationalization',
  'sites_password_security',
  'maintenance_or_update',
  'report_tracker',
  'vulnerability_report_credit',
  'vulnerability_response_process',
  'coding_standards',
  'coding_standards_enforced',
  'build_standard_variables',
  'build_preserve_debug',
  'build_non_recursive',
  'build_repeatable',
  'installation_common',
  'installation_standard_variables',
  'installation_development_quick',
  'external_dependencies',
  'dependency_monitoring',
  'updateable_reused_components',
  'interfaces_current',
  'automated_integration_testing',
  'regression_tests_added50',
  'test_statement_coverage80',
  'test_policy_mandated',
  'tests_documented_added',
  'warnings_strict',
  'implement_secure_design',
  'crypto_weaknesses',
  'crypto_algorithm_agility',
  'crypto_credential_agility',
  'crypto_used_network',
  'crypto_tls12',
  'crypto_certificate_verification',
  'crypto_verification_private',
  'signed_releases',
  'version_tags_signed',
  'input_validation',
  'hardening',
  'assurance_case',
  'static_analysis_common_vulnerabilities',
  'dynamic_analysis_unsafe',
] as const;

// The criteria whose Met answer must give a URL (met_url_required in the same file).
const MET_URL = [
  'contribution',
  'contribution_requirements',
  'license_location',
  'release_notes',
  'report_process',
  'report_archive',
  'vulnerability_report_process',
  'vulnerability_report_private',
  'dco',
  'governance',
  'code_of_conduct',
  'roles_responsibilities',
  'access_continuity',
  'bus_factor',
  'documentation_roadmap',
  'documentation_architecture',
  'documentation_security',
  'documentation_quick_start',
  'documentation_achievements',
  'vulnerability_report_credit',
  'vulnerability_response_process',
  'coding_standards',
  'external_dependencies',
  'assurance_case',
];

/** Every criterion the file answers, each once. */
export const CRITERIA: readonly string[] = [...new Set<string>([...PASSING, ...SILVER])];

const STATUSES = ['Met', 'Unmet', 'N/A'];
const REPOSITORY = 'https://github.com/cdeust/architect-os';
const ISSUE = new RegExp(`${REPOSITORY}/issues/[0-9]+`);
const LINK = new RegExp(`${REPOSITORY}/(?:blob|tree)/main/([^\\s#]+)`, 'g');

/** The refusals of the text of .bestpractices.json; `tracked` holds the paths git tracks in the repository. */
export function bestPracticesRefusals(text: string, tracked: readonly string[]): string[] {
  let answers: unknown;
  try {
    answers = JSON.parse(text);
  } catch {
    return ['.bestpractices.json is not JSON'];
  }
  if (typeof answers !== 'object' || answers === null || Array.isArray(answers))
    return ['.bestpractices.json is not an object'];
  const fields = answers as Record<string, unknown>;
  return [
    ...keyRefusals(fields),
    ...CRITERIA.flatMap((criterion) => answerRefusals(criterion, fields)),
    ...linkRefusals(fields, tracked),
  ];
}

function keyRefusals(fields: Record<string, unknown>): string[] {
  const known = new Set(['_comment', ...CRITERIA.flatMap((c) => [`${c}_status`, `${c}_justification`])]);
  const refusals = Object.keys(fields)
    .filter((key) => !known.has(key))
    .map((key) => `${key} answers no criterion of the passing or silver level`);
  if (typeof fields['_comment'] !== 'string' || fields['_comment'] === '')
    refusals.push('_comment is not a text');
  return refusals;
}

function answerRefusals(criterion: string, fields: Record<string, unknown>): string[] {
  const status = fields[`${criterion}_status`];
  const justification = fields[`${criterion}_justification`];
  if (typeof status !== 'string' || !STATUSES.includes(status))
    return [`${criterion} is not answered Met, Unmet or N/A`];
  if (typeof justification !== 'string' || justification.trim() === '')
    return [`${criterion} has no justification`];
  if (status === 'Unmet' && !ISSUE.test(justification)) return [`${criterion} is Unmet and cites no issue`];
  if (status === 'Met' && MET_URL.includes(criterion) && !/https:\/\//.test(justification))
    return [`${criterion} is Met and gives no URL`];
  return [];
}

function linkRefusals(fields: Record<string, unknown>, tracked: readonly string[]): string[] {
  const refusals: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value !== 'string') continue;
    for (const [, raw] of value.matchAll(LINK)) {
      const path = (raw ?? '').replace(/[).,;:]+$/, '');
      if (!tracked.some((file) => file === path || file.startsWith(`${path}/`)))
        refusals.push(`${key} links to ${path}, which the repository does not track`);
    }
  }
  return refusals;
}
