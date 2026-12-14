(module
 (memory (export "mem") 64)
 ;; row-major float32 GEMV. All target layer widths are divisible by 4.
 (func (export "dense") (param $w i32)(param $x i32)(param $out i32)(param $rows i32)(param $width i32)
  (local $i i32)(local $s f64)
  (loop $row
   (local.set $s (f64.const 0))
   (local.set $i (i32.const 0))
   (loop $col
    (local.set $s (f64.add (local.get $s) (f64.mul
       (f64.promote_f32 (f32.load offset=0 (local.get $w)))
       (f64.promote_f32 (f32.load offset=0 (i32.add (local.get $x) (local.get $i)))))))
    (local.set $s (f64.add (local.get $s) (f64.mul
       (f64.promote_f32 (f32.load offset=4 (local.get $w)))
       (f64.promote_f32 (f32.load offset=4 (i32.add (local.get $x) (local.get $i)))))))
    (local.set $s (f64.add (local.get $s) (f64.mul
       (f64.promote_f32 (f32.load offset=8 (local.get $w)))
       (f64.promote_f32 (f32.load offset=8 (i32.add (local.get $x) (local.get $i)))))))
    (local.set $s (f64.add (local.get $s) (f64.mul
       (f64.promote_f32 (f32.load offset=12 (local.get $w)))
       (f64.promote_f32 (f32.load offset=12 (i32.add (local.get $x) (local.get $i)))))))
    (local.set $w (i32.add (local.get $w)(i32.const 16)))
    (local.set $i (i32.add (local.get $i)(i32.const 16)))
    (br_if $col (i32.lt_u (local.get $i)(local.get $width))))
   (f32.store (local.get $out)(f32.demote_f64 (local.get $s)))
   (local.set $out (i32.add (local.get $out)(i32.const 4)))
   (local.set $rows (i32.sub (local.get $rows)(i32.const 1)))
   (br_if $row (local.get $rows)))))
