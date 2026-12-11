import { LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 16..18)', LEVELS.slice(15, 18));
