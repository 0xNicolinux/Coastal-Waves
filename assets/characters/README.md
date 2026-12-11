# Personagens

As pessoas da vila são os personagens do pacote **KayKit Adventurers 2.0**
(versão gratuita), de Kay Lousberg (https://kaylousberg.com), com licença **CC0**
(domínio público; o crédito é opcional, mas fica aqui). A licença original está em
`KayKit_Adventurers_2.0_FREE/License.txt`.

## O que tem aqui

```
assets/characters/
├── KayKit_Adventurers_2.0_FREE/   pacote original, como veio (glTF, FBX, texturas)
├── personagens.json               tabela: modelos, ossos, clipes de animação
├── personagens.bin                malhas dos 6 modelos e as matrizes dos ossos de cada quadro
└── personagens.png                as 6 texturas, uma embaixo da outra
```

Os três arquivos `personagens.*` são o que o jogo carrega (são bem menores que o
pacote). Eles saem de `tools/build_characters.py`, que lê os `.glb` dos personagens
(Barbarian, Knight, Mage, Ranger, Rogue e Rogue_Hooded) e das animações do
esqueleto médio (Rig_Medium) e grava:

- **Parado / Parado2**: Idle_A e Idle_B
- **Andando / Andando2 / Andando3**: Walking_A, Walking_B e Walking_C
- **Mexendo**: Interact
- **Jogando**: Throw (pescador lançando a linha ou a tarrafa)
- **Pegando**: PickUp (puxando a rede, feirante pegando mercadoria)
- **Usando**: Use_Item (feirante arrumando a barraca)
- **Correndo**: Running_A (quem corre na orla)
- **Sentado**: o pacote não tem animação de sentar, então ela é feita a partir do
  Idle_A dobrando quadril e joelhos (pescadores nos barcos)
- uma **vara de pesca** presa na mão direita (só os pescadores mostram)

## Como gerar de novo

Precisa de Python 3 com `numpy` e `Pillow`:

```
python3 tools/build_characters.py
```
