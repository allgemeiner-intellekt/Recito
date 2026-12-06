import { describe, expect, it } from 'vitest';
import { splitSentences, splitSentenceStrings } from './sentence-splitter';

describe('sentence-splitter', () => {
  it.each([
    ['Hello world. How are you? Fine!', ['Hello world.', 'How are you?', 'Fine!']],
    ['Dr. Smith arrived. He was early.', ['Dr. Smith arrived.', 'He was early.']],
    [
      'U.S. Rep. Jimmy Gomez resigned. He was elected in 2017.',
      ['U.S. Rep. Jimmy Gomez resigned.', 'He was elected in 2017.'],
    ],
    [
      'The paper by Franklin S. Cooper mattered. It still does.',
      ['The paper by Franklin S. Cooper mattered.', 'It still does.'],
    ],
    ['The price is 3.14 dollars. That is cheap.', ['The price is 3.14 dollars.', 'That is cheap.']],
    ['Wait... What happened? Nothing.', ['Wait... What happened?', 'Nothing.']],
    ['First line\nsecond line continues.', ['First line\nsecond line continues.']],
    ['We met Dr.\nSmith today.', ['We met Dr.\nSmith today.']],
    ['He asked ("Ready?")\nthen we left.', ['He asked ("Ready?")', 'then we left.']],
    ['She shouted {Wait!}\nthen left.', ['She shouted {Wait!}', 'then left.']],
    ['He said ("Wait...")\nthen left.', ['He said ("Wait...")\nthen left.']],
    ['First sentence.\nsecond sentence.', ['First sentence.', 'second sentence.']],
    ['这是中文。第二句话。', ['这是中文。', '第二句话。']],
    ['你好吗？我很好！谢谢。', ['你好吗？', '我很好！', '谢谢。']],
    ['This is English. 这是中文。第二句话。', ['This is English.', '这是中文。', '第二句话。']],
    ['价格是3.14元。真便宜。', ['价格是3.14元。', '真便宜。']],
    ['Dr. Smith arrived。他来了。', ['Dr. Smith arrived。', '他来了。']],
    ['नमस्ते दुनिया। आप कैसे हैं?', ['नमस्ते दुनिया।', 'आप कैसे हैं?']],
  ])('splits %j', (input, expected) => {
    expect(splitSentenceStrings(input)).toEqual(expected);
  });

  it('returns exact character offsets for CJK sentences', () => {
    expect(splitSentences('你好。世界。')).toEqual([
      { text: '你好。', startOffset: 0, endOffset: 3 },
      { text: '世界。', startOffset: 3, endOffset: 6 },
    ]);
  });
});
