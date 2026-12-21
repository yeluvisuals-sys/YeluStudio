# Maakt een piepklein ONNX-model (y = 2x + 1) om de AI-rekenmotor te testen zonder grote downloads.
import sys
import onnx
from onnx import helper, TensorProto
x = helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, None])
y = helper.make_tensor_value_info("y", TensorProto.FLOAT, [1, None])
two = helper.make_tensor("two", TensorProto.FLOAT, [], [2.0])
one = helper.make_tensor("one", TensorProto.FLOAT, [], [1.0])
g = helper.make_graph([helper.make_node("Mul", ["x", "two"], ["t"]), helper.make_node("Add", ["t", "one"], ["y"])], "lin", [x], [y], [two, one])
m = helper.make_model(g, opset_imports=[helper.make_opsetid("", 17)])
m.ir_version = 9
onnx.save(m, sys.argv[1])
