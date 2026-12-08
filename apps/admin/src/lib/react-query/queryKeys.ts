export const queryKeys = {
  legalDecisions: {
    queue: () => ['legalDecisions', 'queue'] as const,
    byRequest: (requestId: string) => ['legalDecisions', 'request', requestId] as const,
  },
  dossierTeams: {
    byRequest: (requestId: string) => ['dossierTeams', requestId] as const,
    eligibleMembers: () => ['dossierTeams', 'eligible-members'] as const,
  },
  auth: {
    all: ['auth'] as const,
    me: () => ['auth', 'me'] as const,
    bootstrapStatus: () => ['auth', 'bootstrap-status'] as const,
  },
  settings: {
    all: ['settings'] as const,
    systemParameters: () => ['settings', 'system-parameters'] as const,
    devToolsStatus: () => ['settings', 'dev-tools-status'] as const,
    uploadDiagnostics: () => ['settings', 'upload-diagnostics'] as const,
    systemStatus: () => ['settings', 'system-status'] as const,
  },
  preliminary: {
    all: ['preliminary'] as const,
    workflow: (requestId: string) => ['preliminary', 'workflow', requestId] as const,
    bundle: (requestId: string) => ['preliminary', 'bundle', requestId] as const,
  },
  formal: {
    all: ['formal'] as const,
    bundle: (requestId: string) => ['formal', 'bundle', requestId] as const,
  },
  deepEvaluation: {
    all: ['deepEvaluation'] as const,
    bundle: (requestId: string) => ['deepEvaluation', 'bundle', requestId] as const,
  },
  payments: {
    all: ['payments'] as const,
    financeQueue: () => ['payments', 'finance-queue'] as const,
  },
  courrierTasks: {
    all: ['courrierTasks'] as const,
    queue: () => ['courrierTasks', 'queue'] as const,
  },
  dnCircuit: {
    all: ['dnCircuit'] as const,
    queue: () => ['dnCircuit', 'queue'] as const,
  },
  siteInspection: {
    all: ['siteInspection'] as const,
    bundle: (requestId: string) => ['siteInspection', 'bundle', requestId] as const,
    myQueue: () => ['siteInspection', 'my-queue'] as const,
    oversight: () => ['siteInspection', 'oversight'] as const,
    usersByRole: (role: string) => ['siteInspection', 'users-by-role', role] as const,
  },
  certificates: {
    all: ['certificates'] as const,
    bundle: (requestId: string) => ['certificates', 'bundle', requestId] as const,
    /** Under the bundle key: refreshing the bundle refreshes it too. */
    deliverables: (requestId: string) => ['certificates', 'bundle', requestId, 'deliverables'] as const,
  },
  phaseClosure: {
    all: ['phaseClosure'] as const,
    byPhase: (phaseId: number) => ['phaseClosure', phaseId] as const,
  },
  phases: {
    all: ['phases'] as const,
    summary: (requestId: string) => ['phases', 'summary', requestId] as const,
    dossierState: (requestId: string) => ['phases', 'dossier-state', requestId] as const,
  },
  requests: {
    all: ['requests'] as const,
    cockpit: () => ['requests', 'cockpit'] as const,
  },
  roleAnalytics: {
    all: ['role-analytics'] as const,
    /** One entry per domain / scope / period / custom dates. */
    overview: (query: {
      domain: string;
      scope: string;
      period: string;
      from?: string;
      to?: string;
    }) =>
      [
        'role-analytics',
        query.domain,
        query.scope,
        query.period,
        query.from ?? null,
        query.to ?? null,
      ] as const,
  },
  analytics: {
    all: ['analytics-overview'] as const,
    overview: (filters: unknown) => ['analytics-overview', filters] as const,
  },
  meetings: {
    all: ['meetings'] as const,
    cockpit: (
      from: string,
      to: string,
      meetingType: string,
      status: string,
      phaseCode: string,
      confirmation: string
    ) => ['meetings', 'cockpit', from, to, meetingType, status, phaseCode, confirmation] as const,
  },
  users: {
    all: ['users'] as const,
    list: (search: string, role: string, status: string, page: number, pageSize: number) =>
      ['users', 'list', search, role, status, page, pageSize] as const,
    summary: () => ['users', 'summary'] as const,
  },
};
