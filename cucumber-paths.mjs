export const COMPONENTS = ['packages/*', 'data', 'gateway', 'services/*', 'modules/*', 'tools/*'];
const ROOT_AREAS = ['descriptive', 'infra', 'integration', 'sandbox'];
export const mutationPaths = [
  ...ROOT_AREAS.map((area) => `features/${area}/**/*.feature`),
  ...COMPONENTS.map((component) => `${component}/features/**/*.feature`),
];
