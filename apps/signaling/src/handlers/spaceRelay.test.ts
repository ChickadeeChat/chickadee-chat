import { afterEach, describe, expect, it } from 'vitest';
import { FILE_OFFER_RATE_LIMIT } from '../config';
import { resetState } from '../state';
import { deliver, member } from './deliver';

afterEach(() => resetState());

describe('the file-offer relay', () => {
  // Each offer opens a prompt, and a receiver declining a flood would spend its own socket's limit on the declines.
  it('drops offers past the window without closing the socket, and charges no other relay', () => {
    const ada = member('ada', null);
    const bob = member('bob', null);

    for (let i = 0; i < FILE_OFFER_RATE_LIMIT + 5; i += 1) {
      deliver(ada, { type: 'file-offer', to: bob.peer.id, transferId: `t${i}`, name: 'a.txt', size: 1 });
    }
    deliver(ada, { type: 'file-cancel', to: bob.peer.id, transferId: 't0' });

    expect(bob.fake.of('file-offer')).toHaveLength(FILE_OFFER_RATE_LIMIT);
    expect(bob.fake.of('file-cancel')).toHaveLength(1);
    expect(ada.fake.closed).toBe(false);
  });

  it('charges nothing for an offer with nobody to reach', () => {
    const ada = member('ada', null);
    const bob = member('bob', null);

    for (let i = 0; i < FILE_OFFER_RATE_LIMIT; i += 1) deliver(ada, { type: 'file-offer', to: 'nobody', transferId: `t${i}`, name: 'a.txt', size: 1 });
    deliver(ada, { type: 'file-offer', to: bob.peer.id, transferId: 'real', name: 'a.txt', size: 1 });

    expect(bob.fake.of('file-offer')).toHaveLength(1);
  });
});
