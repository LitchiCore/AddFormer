import unittest
from addition import MODES, prompt, column_add, decode, target, STOP, EQ, PLUS, SOS

class AdditionTests(unittest.TestCase):
    def test_ref(self):
        for a,b,count,chain in [(0,0,0,0),(123,456,0,0),(127,456,1,1),
                                (2828,1515,2,1),(2778,1222,3,3),(10**20-1,1,20,20)]:
            self.assertEqual(column_add(a,b),(str(a+b),count,chain))

    def test_formats(self):
        for mode in MODES:
            tok,pos = prompt(287,156,mode,5)
            self.assertEqual(len(pos),len(tok)-1+5)
            self.assertEqual(tok, [SOS,7,8,2,PLUS,6,5,1,EQ] if mode=='C'
                             else [SOS,2,8,7,PLUS,1,5,6,EQ])
            self.assertEqual(target(287,156,mode),[4,4,3,STOP] if mode=='A' else [3,4,4,STOP])
            for a,b in [(0,0),(999,1),(10**20-1,10**20-1)]:
                self.assertEqual(decode(target(a,b,mode),mode),str(a+b))

    def test_no_oracle(self):
        for mode in MODES:
            self.assertEqual(prompt(999,1,mode,5)[1],prompt(100,1,mode,5)[1])
        tok,pos = prompt(999,1,'D',5)
        self.assertEqual(pos[1:4],[2,1,0])
        self.assertEqual(pos[5],0)
        self.assertEqual(pos[tok.index(EQ):],[0,1,2,3,4])

    def test_malformed(self):
        self.assertEqual(decode([3,0,STOP],'B'),'03')
        self.assertEqual(decode([4,4,3],'A'),'<no_end>')
        self.assertEqual(decode([PLUS,STOP],'C'),'<invalid>')

if __name__=='__main__':
    unittest.main()

