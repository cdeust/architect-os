// The provider the policy file gives a session, as the host lays it out (readable-documents.feature; journal, §282).
import { When } from '@cucumber/cucumber';
import { laid, type World } from './readable-documents.js';

When(
  'its policy gives the build to the provider {string} with the model {string}',
  function (this: World, provider: string, model: string) {
    const item = laid(this);
    const policy = JSON.parse(item.sources.policy);
    policy.step = { build: { ...policy.step.build, provider, model } };
    item.sources = { ...item.sources, policy: JSON.stringify(policy) };
  },
);
