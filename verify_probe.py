"""CPU cross-check for the live attention intervention in the offline demo."""
from unittest.mock import patch

import torch
from torch.nn import functional as F

from addition import prompt
from model import Adder

@torch.inference_mode()
def main():
    torch.set_num_threads(1)
    net = Adder('J').eval()
    weights = torch.load('runs/second/1214/J/step-4000.pt', map_location='cpu', weights_only=True)
    net.load_state_dict(weights)
    tokens, pos = prompt(35847, 27635, 'J', 7)
    assert tokens[11] == 5
    sdpa = F.scaled_dot_product_attention
    # Replace only layer 3's triangular mask. Zero-based column 11 is the
    # last 5 in the prompt. The final query corresponds to the equals sign.
    for head, expected, expected_score in [(None, 2, 21.663), (0, 2, 19.547), (3, 7, 6.890)]:
        calls = 0
        def attention(q, k, v, **kwargs):
            nonlocal calls
            calls += 1
            if calls != 3 or head is None:
                return sdpa(q, k, v, **kwargs)
            size = len(tokens)
            visible = torch.ones(1, 4, size, size, dtype=torch.bool).tril()
            visible[0, head, -1, 11] = False
            return sdpa(q, k, v, attn_mask=visible)
        with patch.object(F, 'scaled_dot_product_attention', attention):
            scores = net(torch.tensor([tokens]), torch.tensor([pos[:len(tokens)]]))[0, -1]
        token = int(scores.argmax())
        print('head', 'base' if head is None else head + 1, 'predicted', token, 'logit(2)', scores[2].item())
        assert calls == 4 and token == expected
        assert abs(scores[2].item() - expected_score) < .001

if __name__ == '__main__':
    main()
