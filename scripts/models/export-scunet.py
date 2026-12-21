# Zet de officiële SCUNet-gewichten (cszn/SCUNet, Apache-2.0) om naar ONNX met vaste tegel van 256×256.
# Gebruik: python export-scunet.py <scunet_color_real_psnr.pth> <uit.onnx>
# Architectuur uit deepinv (BSD-3-Clause), zelfde als het origineel.
import sys, torch
from deepinv.models import SCUNet
m = SCUNet(in_nc=3, pretrained=None)
sd = torch.load(sys.argv[1], map_location='cpu')
m.load_state_dict(sd, strict=True)
m.eval()
x = torch.rand(1, 3, 256, 256)
torch.onnx.export(m, x, sys.argv[2], input_names=['input'], output_names=['output'], opset_version=17, dynamo=False)
print('ok', sys.argv[2])
