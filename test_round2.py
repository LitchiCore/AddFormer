import unittest
import torch
from addition import SUPPORTED_MODES,STOP,EQ,prompt,target,expected,decode
from challenge import propagation
from inference import generate,display_value
from model import Adder,predict
from score_round2 import classify
from train import training_set


class RoundTwoTests(unittest.TestCase):
    def test_paper_examples(self):
        self.assertEqual(prompt(653,49,'H',5)[1],[0,2,3,4,5,2,3,4,5,4,3,2,1])
        for mode in SUPPORTED_MODES:
            tok,pos=prompt(653,49,mode,5)
            self.assertEqual(len(pos),len(tok)-1+5)
            self.assertEqual(len(tok),9 if mode in 'EGH' else 8)
            self.assertEqual(tok[-1],EQ)
            if mode in 'DEFGJK':
                self.assertEqual(pos[len(tok)-1:],[0,1,2,3,4])
            if mode in 'CI':
                self.assertEqual(tok[1:4],[3,5,6])
            self.assertEqual(expected(653,49,mode),'0702' if mode in 'FGHK' else '702')
            self.assertEqual(target(999,1,mode),[1,0,0,0,STOP] if mode=='A' else [0,0,0,1,STOP])

    def test_masking_and_positions(self):
        for mode in SUPPORTED_MODES:
            self.assertEqual(prompt(999,1,mode,5)[1],prompt(111,1,mode,5)[1])
            for a,b in [(0,0),(999999,999999),(653,49),(9,1)]:
                x,p,y=training_set([(a,b)],mode,'cpu')[0]
                tok,pos=prompt(a,b,mode,8)
                self.assertEqual(x[:len(tok)].tolist(),tok)
                self.assertEqual(p[:len(pos)].tolist(),pos)
                self.assertEqual(y[:len(tok)-1].tolist(),[-100]*(len(tok)-1))
                self.assertEqual(y[y!=-100].tolist(),target(a,b,mode))

    def test_carry_logic(self):
        for a,b,k in [(88888,88888,0),(99999,1,4),(99999,0,0),(19999,1,3),(12939,161,1)]:
            self.assertEqual(propagation(a,b),k)

    def test_strict_scoring(self):
        self.assertEqual(classify(653,49,[2,0,7,STOP],'F')['correct'],0)
        self.assertEqual(classify(653,49,[2,0,7,0,STOP],'F')['correct'],1)
        self.assertEqual(classify(653,49,[2,0,7,0],'F')['kind'],'no_end')
        self.assertEqual(classify(653,49,[2,0,7,0,STOP],'D')['correct'],0)
        self.assertEqual(classify(653,49,[2,0,7,STOP],'G')['high_length_only'],1)
        self.assertEqual(display_value('0702','F',3),'702')
        self.assertEqual(display_value('0702','D',3),'0702')
        self.assertEqual(display_value('00','G',1),'0')

    def test_inference_cache(self):
        torch.set_num_threads(2)
        samples=[(0,1),(99,99),(653,49),(999999,1),(999999999999,999999)]
        for mode in SUPPORTED_MODES:
            torch.manual_seed(41)
            net=Adder(mode).eval()
            raw=[decode(seq,mode) for seq in generate(net,samples)]
            self.assertEqual(raw,predict(net,samples,mode),mode)

    def test_combined_control(self):
        a,b=653,49
        self.assertEqual(target(a,b,'K'),target(a,b,'F'))
        self.assertEqual(prompt(a,b,'K',5),prompt(a,b,'J',5))
        net=Adder('J')
        combo=Adder('K')
        combo.load_state_dict(net.state_dict())
        x,p,_=training_set([(a,b)],'K','cpu')[0]
        with torch.no_grad():
            shifted=combo(x[None],p[None],torch.tensor(3))
            self.assertTrue(torch.equal(shifted,net(x[None],3*p[None])))
            self.assertFalse(torch.equal(shifted,net(x[None],p[None])))

if __name__=='__main__':
    unittest.main()

