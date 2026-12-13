import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { detectRedFlags } from '../redFlags';

const kinds = (text: string, lang = 'en') => detectRedFlags(text, lang).map((f) => f.kind).sort();

describe('red flags', () => {
  test('a typical chain forward shows urgency, forward pressure and shouting', () => {
    const flags = detectRedFlags('URGENT!!! RBI is releasing a new 350 rupee note next month. Forward to all your groups before midnight!');
    assert.deepEqual(flags.map((f) => f.kind).sort(), ['chain_forward', 'shouting', 'urgency']);
    const urgency = flags.find((f) => f.kind === 'urgency')!;
    assert.equal(urgency.label, 'False urgency');
    assert.ok(urgency.excerpts.some((e) => /before midnight/i.test(e)));
    assert.ok(urgency.explanation.length > 20);
  });

  test('health hoax: vague authority, miracle cure, secrecy', () => {
    assert.deepEqual(kinds("Doctors say drinking hot water every 15 minutes kills the coronavirus. Media won't show you this."), [
      'miracle_cure',
      'secrecy',
      'vague_authority',
    ]);
  });

  test('scams: free money, personal details, suspicious links', () => {
    assert.deepEqual(kinds('Rs 5000 will be credited to every citizen. Click the link to claim: bit.ly/pm-yojana'), ['free_money', 'suspicious_link']);
    assert.deepEqual(kinds('Your SBI account will be blocked. Update your KYC at http://sbi-kyc.xyz/login'), ['personal_details', 'suspicious_link']);
  });

  test('Hindi and Hinglish messages are understood, with Hindi labels for Hindi results', () => {
    const hi = detectRedFlags('डॉक्टरों का कहना है कि यह नुस्खा कैंसर ठीक कर देता है। सभी को भेजें, मीडिया नहीं दिखाएगा।', 'hi');
    assert.deepEqual(hi.map((f) => f.kind).sort(), ['chain_forward', 'miracle_cure', 'secrecy', 'vague_authority']);
    assert.ok(hi.every((f) => /[ऀ-ॿ]/.test(f.label)), 'Hindi labels');
    assert.deepEqual(kinds('Sabko bhejo jaldi, sarkar sabke khate me paise daal rahi hai'), ['chain_forward', 'free_money', 'urgency']);
  });

  test('calm, factual news gets no red flags', () => {
    for (const t of [
      'The Reserve Bank of India kept the repo rate unchanged at 6.5% on Friday, the Governor said at a press conference in Mumbai.',
      'ISRO successfully launched the PSLV mission from Sriharikota on Monday, according to an official statement.',
      'The Supreme Court will hear the petition next week. The bench asked the Centre to file its reply.',
      'Heavy rain is expected in Kerala over the next two days, the IMD said in its bulletin.',
    ]) {
      assert.deepEqual(detectRedFlags(t), [], t);
    }
  });

  test('common acronyms are not "shouting"; real shouting is', () => {
    assert.deepEqual(kinds('RBI and SBI said UPI and ATM services will work normally, the PIB statement added.'), []);
    assert.ok(kinds('THIS IS VERY IMPORTANT NEWS FOR ALL CITIZENS').includes('shouting'));
  });

  test('empty or odd input is safe', () => {
    assert.deepEqual(detectRedFlags(''), []);
    assert.deepEqual(detectRedFlags(undefined as any), []);
    assert.ok(detectRedFlags('urgent '.repeat(5000)).length <= 10);
  });
});
