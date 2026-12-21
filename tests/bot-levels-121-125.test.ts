import { LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 121..125)', LEVELS.slice(120, 125), {
  determinism: [LEVELS[124]!],
});
