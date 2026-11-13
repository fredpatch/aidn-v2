import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchPreliminaryWorkflow } from '../../../../lib/api/preliminary-workflow.api';
import { apiErrorMessage } from '../../../../lib/axios';
import { notify } from '../../../../lib/notify';
import { queryKeys } from '../../../../lib/react-query/queryKeys';

type Scope = 'meeting' | 'proposal' | 'circuit' | 'phase';
export function usePreliminaryWorkflow(requestId: string | undefined) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.preliminary.workflow(requestId ?? ''),
    queryFn: () => fetchPreliminaryWorkflow(requestId!),
    enabled: !!requestId,
  });
  async function refresh(scope: Scope = 'phase') {
    const keys = [
      queryKeys.preliminary.all,
      queryKeys.requests.all,
      queryKeys.phases.all,
      queryKeys.phaseClosure.all,
    ] as Array<readonly unknown[]>;
    if (scope === 'meeting') keys.push(queryKeys.meetings.all, queryKeys.analytics.all);
    if (scope === 'proposal')
      keys.push(
        queryKeys.dossierTeams.byRequest(requestId!),
        queryKeys.legalDecisions.byRequest(requestId!),
        queryKeys.dnCircuit.all
      );
    if (scope === 'circuit') keys.push(queryKeys.courrierTasks.all, queryKeys.dnCircuit.all);
    await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
  }
  const mutation = useMutation({
    mutationFn: async ({
      operation,
    }: {
      operation: () => Promise<unknown>;
      message: string;
      scope: Scope;
    }) => operation(),
    onSuccess: async (_result, input) => {
      await refresh(input.scope);
      notify.success(input.message);
    },
    onError: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.preliminary.workflow(requestId ?? '') });
    },
  });
  return {
    ...query,
    refresh,
    busy: mutation.isPending,
    commandError: mutation.error
      ? apiErrorMessage(mutation.error, 'Action impossible. Réessayez après actualisation.')
      : null,
    async run(operation: () => Promise<unknown>, message: string, scope: Scope = 'phase') {
      try {
        await mutation.mutateAsync({ operation, message, scope });
        return true;
      } catch {
        return false;
      }
    },
  };
}
