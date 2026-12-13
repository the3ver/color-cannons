import { LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 81..85)', LEVELS.slice(80, 85));
