import test from 'node:test';
import { runReverseProofChecks } from './reverse-proof-check.js';

test('反序打样验收数据、变异歧义与顺序分类', () => {
  runReverseProofChecks({ writeArtifacts: false });
});
