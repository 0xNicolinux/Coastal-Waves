# Coastal Waves

Simulador de ondas do mar e do litoral em tempo real, direto no navegador (WebGL2).
Uma ilha com praia, morros e um farol, cercada por um mar que muda com o vento,
a hora do dia e o tempo.

## O que tem

- **Mar aberto por FFT (método de Tessendorf)**: espectro JONSWAP com direção do vento,
  em três escalas ao mesmo tempo (ondulação de 320 m, ondas de 48 m e marolas de 9 m),
  para o mar ter detalhe de perto e não mostrar repetição de longe.
- **Cristas pontudas e espuma**: deslocamento horizontal das ondas e espuma onde a
  superfície dobra, que se acumula e some aos poucos.
- **Ondas na costa**: as ondas crescem no raso, inclinam para a praia e quebram;
  a espuma sobe e desce na areia molhada.
- **Ilha gerada por código**: praia, morros, rochas, fundo do mar com plataforma rasa,
  cáusticas na areia debaixo d'água.
- **Farol** com facho de luz girando, que ilumina o mar à noite e na tempestade.
- **Céu** com sol, pôr do sol, lua, estrelas e nuvens; tempestade com chuva, neblina e
  relâmpagos.
- **Som gerado na hora** (arrebentação, vento e trovões), sem arquivos de áudio.
- **Leve**: nenhuma textura, modelo ou som para baixar; o projeto inteiro tem poucos KB.

## Como abrir

O código usa módulos JavaScript, então precisa ser servido por um servidor
(abrir o `index.html` direto do disco não funciona). Qualquer um serve:

```bash
npx serve .
# ou
python3 -m http.server 8000
```

Depois abra o endereço que aparecer (por exemplo `http://localhost:8000`).

Também funciona no GitHub Pages: em **Settings → Pages**, escolha a branch `main` e a pasta `/ (root)`.

## Controles

- Arrastar: girar a câmera
- Botão direito ou Shift + arrastar: mover
- Roda do mouse ou pinça: zoom
- Teclado: `W A S D` para andar, `Q`/`E` para girar, `R`/`F` para zoom

O painel tem clima pronto (manhã, pôr do sol, noite, tempestade), hora do dia,
vento, direção do vento, tempestade, altura das ondas, pontas das cristas, som
e qualidade gráfica.

## Organização do código

| Arquivo | O que faz |
| --- | --- |
| `src/main.js` | Junta tudo: laço de desenho, clima, painel |
| `src/ocean-fft.js` | Espectro do mar e FFT na placa de vídeo |
| `src/island.js` | Gera a ilha, a distância até a costa e o lugar do farol |
| `src/geometry.js` | Modelo do farol, da casa e do facho |
| `src/camera.js` | Câmera com mouse, toque e teclado |
| `src/audio.js` | Som com Web Audio |
| `src/gl.js` | Utilitários de WebGL2 |
| `src/shaders/` | Shaders do céu, mar, ilha, farol e chuva |

## Requisitos

Navegador com WebGL2 e suporte a desenhar em texturas de ponto flutuante
(Chrome, Edge, Firefox e Safari recentes). No celular, a qualidade começa em "Baixa".
