# -*- coding: utf-8 -*-
"""Le a aba 'Controle Marco' de CONTROLE CONTAS.xlsx e gera seed.json,
o arquivo de carga inicial do Firestore.

Uso: py scripts/extrair_planilha.py
"""
import json, re, unicodedata
from pathlib import Path
import openpyxl

RAIZ = Path(__file__).resolve().parent.parent
PLANILHA = RAIZ / "CONTROLE CONTAS.xlsx"
SAIDA = RAIZ / "seed.json"

CATEGORIA = {
    "claro": "telecom", "vivo": "telecom", "embratel": "telecom",
    "algar telecom": "telecom",
    "energisa": "energia", "cemig": "energia", "cpfl": "energia",
    "sabesp": "agua", "saerp": "agua", "aguas guariroba": "agua",
    "saae": "agua", "sanasa": "agua", "dae": "agua",
}

# OK/ok/Ok -> pego; vazio -> pendente; XX/XXXX -> nao se aplica; C -> cancelado.
# Os demais codigos (P, N, NT, ?, Conta Nova) viram pendente e o codigo
# original fica preservado em `notas`, para nao se perder nada da planilha.
STATUS = {
    "ok": "pego",
    "": "pendente",
    "xx": "na", "xxxx": "na",
    "c": "cancelado",
}


def sem_acento(txt):
    return "".join(c for c in unicodedata.normalize("NFD", txt)
                   if unicodedata.category(c) != "Mn")


def limpo(v):
    if v is None:
        return None
    s = str(v).strip()
    s = re.sub(r"\s+", " ", s)
    return s or None


def slug(txt):
    s = sem_acento(txt).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s


def dia_vencimento(v):
    if v is None:
        return None
    try:
        d = int(float(str(v).strip()))
    except ValueError:
        return None
    return d if 1 <= d <= 31 else None


def main():
    wb = openpyxl.load_workbook(PLANILHA, data_only=True)
    ws = wb["Controle Marco"]
    linhas = list(ws.iter_rows(min_row=1, max_row=ws.max_row, max_col=37, values_only=True))

    meses = []          # ["2024-08", ...]
    operadora = None
    rotulo_id = None
    link_bloco = None
    servico_anterior = None
    contratos = []
    usados = set()

    for linha in linhas:
        col_a = limpo(linha[0])

        # cabecalho de bloco: "Operadora Claro", "Operadora CPFL", ...
        if col_a and col_a.lower().startswith("operadora"):
            operadora = col_a[len("operadora"):].strip()
            rotulo_id = limpo(linha[5]) or "Numero da Conta"
            link_bloco = None
            servico_anterior = None
            if not meses:
                for cel in linha[11:37]:
                    if cel is not None:
                        meses.append(f"{cel.year:04d}-{cel.month:02d}")
            continue

        if operadora is None:
            continue

        razao = limpo(linha[1])
        if not col_a and not razao:
            continue
        if razao is None:
            continue

        servico = col_a or servico_anterior
        servico_anterior = servico

        # a coluna G ora traz o link do portal, ora o CNPJ repetido (sujeira
        # da planilha). Quando nao for URL, herda o link ja visto no bloco.
        bruto_g = limpo(linha[6])
        if bruto_g and re.match(r"^https?://", bruto_g):
            link = bruto_g
            link_bloco = link
        elif bruto_g and "." in bruto_g and "/" in bruto_g and "@" not in bruto_g and not bruto_g[0].isdigit():
            link = "https://" + bruto_g          # ex.: algar.com.br/AreaCliente...
            link_bloco = link
        else:
            link = link_bloco

        marcacoes, notas = {}, {}
        for i, cel in enumerate(linha[11:37]):
            if i >= len(meses):
                break
            bruto = limpo(cel) or ""
            chave = STATUS.get(bruto.lower())
            marcacoes[meses[i]] = chave or "pendente"
            if chave is None and bruto:
                notas[meses[i]] = bruto

        base = f"{slug(operadora)}-{slug(razao)[:24]}-{slug(limpo(linha[2]) or 'sc')[:14]}"
        doc_id, n = base, 2
        while doc_id in usados:
            doc_id, n = f"{base}-{n}", n + 1
        usados.add(doc_id)

        contratos.append({
            "id": doc_id,
            "operadora": operadora,
            "categoria": CATEGORIA.get(sem_acento(operadora).lower(), "telecom"),
            "servico": servico,
            "razaoSocial": razao,
            "cidade": limpo(linha[2]),
            "acesso": limpo(linha[3]),
            "emailRecebimento": limpo(linha[4]),
            "identificador": limpo(linha[5]),
            "rotuloIdentificador": rotulo_id,
            "link": link,
            "cnpj": limpo(linha[7]),
            "login": limpo(linha[8]),
            "senha": limpo(linha[9]),
            "diaVencimento": dia_vencimento(linha[10]),
            "ordem": len(contratos),
            "ativo": True,
            "meses": marcacoes,
            "notas": notas,
        })

    # linhas do topo de um bloco podem aparecer antes do primeiro link valido;
    # completa com o link ja conhecido da mesma operadora.
    link_por_operadora = {}
    for c in contratos:
        if c["link"] and c["operadora"] not in link_por_operadora:
            link_por_operadora[c["operadora"]] = c["link"]
    for c in contratos:
        if not c["link"]:
            c["link"] = link_por_operadora.get(c["operadora"])

    saida = {"meses": meses, "contratos": contratos}
    SAIDA.write_text(json.dumps(saida, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"{len(contratos)} contratos, {len(meses)} meses -> {SAIDA.name}")
    por_op = {}
    for c in contratos:
        por_op[c["operadora"]] = por_op.get(c["operadora"], 0) + 1
    for op, n in por_op.items():
        print(f"  {op}: {n}")
    sem_link = [c["id"] for c in contratos if not c["link"]]
    if sem_link:
        print("sem link de portal:", ", ".join(sem_link))


if __name__ == "__main__":
    main()
