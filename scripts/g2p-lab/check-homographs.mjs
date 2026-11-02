// Expected readings for words said by meaning; eSpeak is no reference here (it reads "read" as present every time).
import { sentenceChunks } from './port.mjs';

// [line, the word's IPA expected somewhere in the line]
const CASES = [
  ['I live in London', 'lˈɪv'],
  ['we are going live in five', 'lˈaɪv'],
  ['the live stream starts soon', 'lˈaɪv'],
  ['is the server live', 'lˈaɪv'],
  ['where do you live', 'lˈɪv'],
  ['cats have nine lives', 'lˈaɪvz'],
  ['she lives nearby', 'lˈɪvz'],
  ['I read it yesterday', 'ɹˈɛd'],
  ['I will read it later', 'ɹˈiːd'],
  ['have you read the patch notes', 'ɹˈɛd'],
  ['did you read it', 'ɹˈiːd'],
  ['I read every night', 'ɹˈiːd'],
  ['he read the whole thing', 'ɹˈɛd'],
  ['that was so close', 'klˈoʊs'],
  ['close the door please', 'klˈoʊz'],
  ['can you close it', 'klˈoʊz'],
  ['what is the use', 'jˈuːs'],
  ['I use that one', 'jˈuːz'],
  ['let me record it', 'ɹᵻkˈɔːɹd'],
  ['that is a new record', 'ɹˈɛkɚd'],
  ['take the lead', 'lˈiːd'],
  ['time to wind down', 'wˈaɪnd'],
  ['the wind is loud', 'wˈɪnd'],
  ['turn up the bass', 'bˈeɪs'],
  ['the present was nice', 'pɹˈɛzənt'],
  ['I will present it', 'pɹɪzˈɛnt'],
  ['we live here', 'lˈɪv'],
  ['had you read it before', 'ɹˈɛd'],
];

let fail = 0;
for (const [line, want] of CASES) {
  const got = sentenceChunks(line).chunks.join(' ');
  if (!got.includes(want)) {
    fail++;
    console.log(`FAIL ${JSON.stringify(line)}: want ${want}, got ${got}`);
  }
}
console.log(`${CASES.length - fail}/${CASES.length} pass`);
