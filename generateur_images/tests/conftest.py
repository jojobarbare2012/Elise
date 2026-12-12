"""
Prépare un environnement de test isolé : dossiers temporaires et un
minuscule modèle Stable Diffusion aux poids aléatoires (quelques Mo),
fabriqué sur place : aucun téléchargement.
"""

import json
import os
import sys
import tempfile
from pathlib import Path

RACINE_TEST = Path(tempfile.mkdtemp(prefix="generateur_images_test_"))
for nom, dossier in [("IMAGES_MODELES", "modeles"), ("IMAGES_LORAS", "loras"),
                     ("IMAGES_VAE", "vae"), ("IMAGES_SORTIES", "sorties")]:
    os.environ[nom] = str(RACINE_TEST / dossier)
    (RACINE_TEST / dossier).mkdir()

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402


def _tokenizer(dossier: Path):
    from transformers import CLIPTokenizer

    # Table octet -> caractère des tokenizers BPE « byte-level » (GPT-2, CLIP).
    bs = list(range(ord("!"), ord("~") + 1)) + list(range(ord("¡"), ord("¬") + 1)) + list(range(ord("®"), ord("ÿ") + 1))
    cs = bs[:]
    n = 0
    for b in range(256):
        if b not in bs:
            bs.append(b)
            cs.append(256 + n)
            n += 1
    octets = [chr(c) for c in cs]
    vocab = {}
    for c in octets:
        vocab[c] = len(vocab)
    for c in octets:
        vocab[c + "</w>"] = len(vocab)
    vocab["<|startoftext|>"] = len(vocab)
    vocab["<|endoftext|>"] = len(vocab)
    dossier.mkdir(parents=True, exist_ok=True)
    (dossier / "vocab.json").write_text(json.dumps(vocab))
    (dossier / "merges.txt").write_text("#version: 0.2\n")
    return CLIPTokenizer(str(dossier / "vocab.json"), str(dossier / "merges.txt"), model_max_length=77)


def fabriquer_mini_sd(destination: Path):
    import torch
    from diffusers import AutoencoderKL, DDIMScheduler, StableDiffusionPipeline, UNet2DConditionModel
    from transformers import CLIPTextConfig, CLIPTextModel

    torch.manual_seed(0)
    unet = UNet2DConditionModel(
        block_out_channels=(32, 64), layers_per_block=1, sample_size=16, in_channels=4, out_channels=4,
        down_block_types=("DownBlock2D", "CrossAttnDownBlock2D"),
        up_block_types=("CrossAttnUpBlock2D", "UpBlock2D"), cross_attention_dim=32, norm_num_groups=8)
    vae = AutoencoderKL(
        block_out_channels=[16, 32], in_channels=3, out_channels=3,
        down_block_types=["DownEncoderBlock2D"] * 2, up_block_types=["UpDecoderBlock2D"] * 2,
        latent_channels=4, norm_num_groups=8)
    encodeur = CLIPTextModel(CLIPTextConfig(
        hidden_size=32, intermediate_size=37, num_attention_heads=4, num_hidden_layers=3,
        vocab_size=600, bos_token_id=512, eos_token_id=513, pad_token_id=513, max_position_embeddings=77))
    tokenizer = _tokenizer(RACINE_TEST / "_tok")
    planif = DDIMScheduler(beta_start=0.00085, beta_end=0.012, beta_schedule="scaled_linear",
                           clip_sample=False, set_alpha_to_one=False)
    pipe = StableDiffusionPipeline(vae=vae, text_encoder=encodeur, tokenizer=tokenizer, unet=unet,
                                   scheduler=planif, safety_checker=None, feature_extractor=None,
                                   requires_safety_checker=False)
    pipe.save_pretrained(str(destination))
    return pipe


def fabriquer_mini_lora(pipe, destination: Path):
    from diffusers import StableDiffusionPipeline
    from diffusers.utils import convert_state_dict_to_diffusers
    from peft import LoraConfig
    from peft.utils import get_peft_model_state_dict

    pipe.unet.add_adapter(LoraConfig(r=4, lora_alpha=4, target_modules=["to_q", "to_k", "to_v", "to_out.0"],
                                     init_lora_weights=False))
    couches = convert_state_dict_to_diffusers(get_peft_model_state_dict(pipe.unet))
    destination.mkdir(parents=True, exist_ok=True)
    StableDiffusionPipeline.save_lora_weights(str(destination), unet_lora_layers=couches,
                                              weight_name="mini_lora.safetensors")


@pytest.fixture(scope="session")
def racine():
    pipe = fabriquer_mini_sd(RACINE_TEST / "modeles" / "mini-sd")
    fabriquer_mini_lora(pipe, RACINE_TEST / "loras")
    return RACINE_TEST
