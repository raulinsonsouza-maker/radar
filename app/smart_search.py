"""Parser inteligente em português para a barra de busca do Radar (/app).

Interpreta consultas em linguagem natural (100% local, <10ms) como:
  - "constrututoras na cidade de são paulo" -> setor=construcao-civil, municipios=[SAO PAULO]
  - "clínicas campinas e sorocaba com whatsapp" -> setor=clinicas-hospitais, municipios=[CAMPINAS, SOROCABA], tem_telefone=True
  - "restaurantes no sul com mais de 5 anos" -> setor=restaurantes-bares, ufs=['PR','RS','SC'], idade_min='5'
  - "software sp e mg capital acima de 500 mil matriz" -> setor=software-ti, ufs=['SP','MG'], capital_min='500000', matriz_filial='1'
  - "Symbius" -> busca literal por nome da empresa (understood=False)
"""

from __future__ import annotations

import difflib
import re
import unicodedata
from typing import Any, Callable


def _norm(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    s = "".join(ch for ch in nfkd if not unicodedata.combining(ch)).lower()
    s = re.sub(r"[^a-z0-9\s\-,\.]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


STATE_NAMES: dict[str, str] = {
    "acre": "AC",
    "alagoas": "AL",
    "amapa": "AP",
    "amazonas": "AM",
    "bahia": "BA",
    "ceara": "CE",
    "distrito federal": "DF",
    "brasilia": "DF",
    "espirito santo": "ES",
    "goias": "GO",
    "maranhao": "MA",
    "mato grosso": "MT",
    "mato grosso do sul": "MS",
    "minas gerais": "MG",
    "para": "PA",
    "paraiba": "PB",
    "parana": "PR",
    "pernambuco": "PE",
    "piaui": "PI",
    "rio de janeiro": "RJ",
    "rio grande do norte": "RN",
    "rio grande do sul": "RS",
    "rondonia": "RO",
    "roraima": "RR",
    "santa catarina": "SC",
    "sao paulo": "SP",
    "sergipe": "SE",
    "tocantins": "TO",
}

VALID_UFS = set(STATE_NAMES.values())

REGIONS: dict[str, tuple[str, list[str]]] = {
    "sudeste": ("Sudeste", ["ES", "MG", "RJ", "SP"]),
    "sul": ("Sul", ["PR", "RS", "SC"]),
    "nordeste": ("Nordeste", ["AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"]),
    "centro oeste": ("Centro-Oeste", ["DF", "GO", "MS", "MT"]),
    "centro-oeste": ("Centro-Oeste", ["DF", "GO", "MS", "MT"]),
    "norte": ("Norte", ["AC", "AM", "AP", "PA", "RO", "RR", "TO"]),
}

SECTOR_LABELS: dict[str, str] = {
    "agronegocio": "Agronegócio",
    "mineracao": "Mineração",
    "alimentos-bebidas": "Alimentos e bebidas",
    "textil-calcados": "Têxtil e calçados",
    "madeira-papel-graficas": "Madeira, papel e gráficas",
    "quimica-farmaceutica": "Química e farmacêutica",
    "borracha-plastico-vidro": "Borracha, plástico e vidro",
    "metalurgia": "Metalurgia",
    "eletronicos-eletricos": "Eletrônicos e elétricos",
    "maquinas-equipamentos": "Máquinas e equipamentos",
    "veiculos-pecas": "Veículos e autopeças",
    "moveis-outras-industrias": "Móveis e indústrias",
    "manutencao-industrial": "Manutenção industrial",
    "energia-gas": "Energia e gás",
    "agua-saneamento": "Água e saneamento",
    "construcao-civil": "Construção civil",
    "concessionarias-oficinas": "Concessionárias e oficinas",
    "atacadistas-distribuidores": "Atacadistas e distribuidores",
    "varejo-lojas": "Varejo e lojas",
    "transporte": "Transporte",
    "logistica-entregas": "Logística e entregas",
    "hoteis-hospedagem": "Hotéis e hospedagem",
    "restaurantes-bares": "Restaurantes e bares",
    "editoras-audiovisual": "Editoras e audiovisual",
    "telecom-internet": "Telecom e internet",
    "software-ti": "Software e TI",
    "bancos-seguros": "Bancos e seguros",
    "imobiliarias": "Imobiliárias",
    "contabilidade-advocacia": "Contabilidade e advocacia",
    "consultoria-gestao": "Consultoria e gestão",
    "engenharia-arquitetura": "Engenharia e arquitetura",
    "marketing-publicidade": "Marketing e publicidade",
    "design-servicos-tecnicos": "Design e serviços técnicos",
    "clinicas-veterinarias": "Clínicas veterinárias",
    "locacao-equipamentos": "Locação de equipamentos",
    "recrutamento-rh": "Recrutamento e RH",
    "viagem-turismo": "Viagem e turismo",
    "seguranca-limpeza-facilities": "Segurança, limpeza e facilities",
    "servicos-administrativos": "Serviços administrativos",
    "escolas-educacao": "Escolas e educação",
    "clinicas-hospitais": "Clínicas e hospitais",
    "assistencia-social": "Assistência social",
    "cultura-eventos-esporte": "Cultura, eventos e esporte",
    "associacoes-sindicatos-igrejas": "Associações e igrejas",
    "reparos-servicos-pessoais": "Serviços pessoais e reparos",
}

SECTOR_KEYWORDS: dict[str, list[str]] = {
    "agronegocio": ["agronegocio", "agro", "agricultura", "pecuaria", "fazenda", "fazendas", "agropecuaria", "rural"],
    "mineracao": ["mineracao", "mineradora", "mineradoras", "extracao"],
    "alimentos-bebidas": ["alimentos", "bebidas", "frigorifico", "laticinios", "industria alimenticia"],
    "textil-calcados": ["textil", "confeccao", "confeccoes", "calcados", "roupas", "malharia", "vestuario"],
    "madeira-papel-graficas": ["madeira", "madeireira", "papel", "grafica", "graficas", "embalagens"],
    "quimica-farmaceutica": ["quimica", "farmaceutica", "cosmeticos", "laboratorio industrial"],
    "borracha-plastico-vidro": ["borracha", "plastico", "plasticos", "vidro", "vidracaria"],
    "metalurgia": ["metalurgia", "metalurgica", "metalurgicas", "serralheria", "siderurgia", "usinagem"],
    "eletronicos-eletricos": ["eletronicos", "eletricos", "automacao", "equipamentos eletricos"],
    "maquinas-equipamentos": ["maquinas", "equipamentos", "maquinario"],
    "veiculos-pecas": ["veiculos", "autopecas", "pecas automotivas", "montadora"],
    "moveis-outras-industrias": ["moveis", "marcenaria", "marcenarias", "movelaria", "colchoes"],
    "manutencao-industrial": ["manutencao industrial", "caldeiraria", "manutencao de maquinas"],
    "energia-gas": ["energia", "energia solar", "fotovoltaica", "gas", "solar"],
    "agua-saneamento": ["saneamento", "reciclagem", "residuos", "ambiental"],
    "construcao-civil": [
        "construcao", "construcao civil", "construtora", "construtoras",
        "incorporadora", "incorporadoras", "empreiteira", "empreiteiras",
        "engenharia civil", "obras", "terraplanagem",
    ],
    "concessionarias-oficinas": ["concessionaria", "concessionarias", "oficina", "oficinas", "mecanica", "mecanicas", "revenda de veiculos", "funilaria"],
    "atacadistas-distribuidores": ["atacado", "atacadista", "atacadistas", "distribuidora", "distribuidoras", "distribuidor", "distribuidores"],
    "varejo-lojas": ["varejo", "loja", "lojas", "comercio", "supermercado", "supermercados", "mercado", "mercados", "farmacia", "farmacias", "drogaria", "drogarias", "padaria", "padarias", "otica", "oticas"],
    "transporte": ["transporte", "transportadora", "transportadoras", "frete", "fretes", "rodoviario"],
    "logistica-entregas": ["logistica", "armazem", "armazenagem", "entregas", "courier"],
    "hoteis-hospedagem": ["hotel", "hoteis", "pousada", "pousadas", "hospedagem", "resort"],
    "restaurantes-bares": ["restaurante", "restaurantes", "bar", "bares", "lanchonete", "lanchonetes", "pizzaria", "pizzarias", "cafeteria", "cafeterias", "alimentacao", "gastronomia", "hamburgueria"],
    "editoras-audiovisual": ["editora", "editoras", "audiovisual", "produtora", "produtoras", "cinema"],
    "telecom-internet": ["telecom", "provedor", "provedores", "internet", "isp", "telecomunicacoes"],
    "software-ti": ["software", "ti", "tecnologia", "sistemas", "desenvolvimento", "saas", "startup", "startups", "informatica"],
    "bancos-seguros": ["banco", "bancos", "seguros", "seguradora", "corretora de seguros", "financeira", "fintech", "credito"],
    "imobiliarias": ["imobiliaria", "imobiliarias", "imoveis", "corretora de imoveis"],
    "contabilidade-advocacia": ["contabilidade", "contador", "contadores", "escritorio contabil", "advocacia", "advogado", "advogados", "juridico", "auditoria"],
    "consultoria-gestao": ["consultoria", "consultorias", "gestao empresarial"],
    "engenharia-arquitetura": ["engenharia", "arquitetura", "arquiteto", "arquitetos", "projetos"],
    "marketing-publicidade": ["marketing", "publicidade", "agencia", "agencias", "propaganda", "comunicacao"],
    "design-servicos-tecnicos": ["design", "fotografia", "traducao", "servicos tecnicos"],
    "clinicas-veterinarias": ["veterinaria", "veterinarias", "clinica veterinaria", "pet", "petshop", "pet shop"],
    "locacao-equipamentos": ["locacao", "aluguel", "locadora", "locadoras"],
    "recrutamento-rh": ["rh", "recrutamento", "recursos humanos", "selecao", "terceirizacao"],
    "viagem-turismo": ["turismo", "viagem", "viagens", "agencia de viagens"],
    "seguranca-limpeza-facilities": ["seguranca", "vigilancia", "limpeza", "conservacao", "facilities", "portaria"],
    "servicos-administrativos": ["call center", "cobranca", "servicos administrativos", "bpo"],
    "escolas-educacao": ["escola", "escolas", "educacao", "faculdade", "faculdades", "curso", "cursos", "ensino", "colegio", "colegios", "idiomas"],
    "clinicas-hospitais": [
        "clinica", "clinicas", "hospital", "hospitais", "saude", "medico", "medicos",
        "odontologia", "odonto", "dentista", "dentistas", "odontologica", "odontologicas",
        "estetica", "fisioterapia", "laboratorio", "laboratorios", "psicologia",
    ],
    "assistencia-social": ["assistencia social", "ong", "casa de repouso"],
    "cultura-eventos-esporte": ["academia", "academias", "eventos", "esporte", "cultura", "fitness", "clube"],
    "associacoes-sindicatos-igrejas": ["associacao", "sindicato", "igreja", "cooperativa"],
    "reparos-servicos-pessoais": ["salao", "salao de beleza", "barbearia", "lavanderia", "assistencia tecnica", "reparos"],
}

_TERM_TO_SECTOR: dict[str, str] = {}
for _slug, _terms in SECTOR_KEYWORDS.items():
    for _t in _terms:
        _TERM_TO_SECTOR[_norm(_t)] = _slug
_ALL_SECTOR_TERMS = list(_TERM_TO_SECTOR.keys())

_STOPWORDS = {
    "em", "no", "na", "nos", "nas", "de", "do", "da", "dos", "das",
    "para", "por", "com", "sem", "e", "ou", "empresas", "empresa",
    "estado", "estados", "cidade", "cidades", "regiao", "brasil",
    "ativas", "ativo", "porte", "anos", "ano", "reais", "rs",
}


def _parse_money(num_str: str, unit: str) -> str:
    val = float(num_str.replace(".", "").replace(",", "."))
    u = (unit or "").lower().strip()
    if u in ("mil", "k"):
        val *= 1_000
    elif u in ("milhao", "milhoes", "mi", "m"):
        val *= 1_000_000
    return str(int(val))


def parse_smart_query(
    raw_q: str,
    get_municipios: Callable[[], list[dict[str, Any]]] | None = None,
    get_nichos: Callable[[], list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Interpreta uma frase em português e retorna filtros estruturados + resumo legível."""
    q_orig = (raw_q or "").strip()
    if not q_orig:
        return {"understood": False}

    # CNPJ (muitos dígitos): mantém busca literal
    if sum(ch.isdigit() for ch in q_orig) >= 8:
        return {"understood": False}

    text = _norm(q_orig).replace(",", " ")
    text = re.sub(r"\s+", " ", text).strip()

    setores: list[str] = []
    nichos: list[str] = []
    ufs: list[str] = []
    municipios: list[dict[str, str]] = []
    porte = ""
    idade_min = ""
    idade_max = ""
    capital_min = ""
    capital_max = ""
    matriz_filial = ""
    tem_telefone = False
    tem_email = False
    tem_socio_admin = False
    ddd = ""
    summary: list[str] = []

    # 1. DDD (ex.: "ddd 11", "ddd 19")
    m_ddd = re.search(r"\bddd\s*(\d{2})\b", text)
    if m_ddd:
        ddd = m_ddd.group(1)
        summary.append(f"DDD {ddd}")
        text = text[: m_ddd.start()] + " " + text[m_ddd.end() :]

    # 2. Capital social (ex.: "capital acima de 500 mil", "capital minimo 1 milhao", "capital ate 100k")
    m_cap_min = re.search(
        r"\bcapital(?:\s+social)?\s+(?:acima\s+de|maior\s+que|minimo(?:\s+de)?|de\s+pelo\s+menos|>)\s*(?:r\$\s*)?(\d+(?:[.,]\d+)?)\s*(milhoes|milhao|mil|mi|k|m)?\b",
        text,
    )
    if m_cap_min:
        capital_min = _parse_money(m_cap_min.group(1), m_cap_min.group(2) or "")
        summary.append(f"Capital ≥ R$ {int(capital_min):,}".replace(",", "."))
        text = text[: m_cap_min.start()] + " " + text[m_cap_min.end() :]

    m_cap_max = re.search(
        r"\bcapital(?:\s+social)?\s+(?:ate|abaixo\s+de|menor\s+que|maximo(?:\s+de)?|<)\s*(?:r\$\s*)?(\d+(?:[.,]\d+)?)\s*(milhoes|milhao|mil|mi|k|m)?\b",
        text,
    )
    if m_cap_max:
        capital_max = _parse_money(m_cap_max.group(1), m_cap_max.group(2) or "")
        summary.append(f"Capital ≤ R$ {int(capital_max):,}".replace(",", "."))
        text = text[: m_cap_max.start()] + " " + text[m_cap_max.end() :]

    # 3. Tempo de empresa / idade
    m_age_between = re.search(r"\bentre\s+(\d{1,2})\s+e\s+(\d{1,2})\s+anos?\b", text)
    if m_age_between:
        idade_min, idade_max = m_age_between.group(1), m_age_between.group(2)
        summary.append(f"{idade_min} a {idade_max} anos")
        text = text[: m_age_between.start()] + " " + text[m_age_between.end() :]
    else:
        m_age_min = re.search(r"\b(?:com\s+)?(?:mais\s+de|acima\s+de|pelo\s+menos)\s+(\d{1,2})\s+anos?\b", text)
        if m_age_min:
            idade_min = m_age_min.group(1)
            summary.append(f"{idade_min}+ anos")
            text = text[: m_age_min.start()] + " " + text[m_age_min.end() :]
        m_age_max = re.search(r"\b(?:com\s+)?(?:ate|menos\s+de)\s+(\d{1,2})\s+anos?\b", text)
        if m_age_max:
            idade_max = m_age_max.group(1)
            summary.append(f"Até {idade_max} anos")
            text = text[: m_age_max.start()] + " " + text[m_age_max.end() :]
        elif re.search(r"\b(novas|recem\s+abertas|abertas\s+este\s+ano|ultimos\s+12\s+meses)\b", text):
            idade_min, idade_max = "0", "1"
            summary.append("Novas (até 1 ano)")
            text = re.sub(r"\b(novas|recem\s+abertas|abertas\s+este\s+ano|ultimos\s+12\s+meses)\b", " ", text)

    # 4. Qualificadores comerciais
    for pat in (r"\bcom\s+whatsapp\b", r"\bcom\s+zap\b", r"\bcom\s+telefone\b", r"\bcom\s+contato\b"):
        if re.search(pat, text):
            tem_telefone = True
            text = re.sub(pat, " ", text)
    if tem_telefone:
        summary.append("Com telefone")

    if re.search(r"\bcom\s+e\-?mail\b", text):
        tem_email = True
        summary.append("Com e-mail")
        text = re.sub(r"\bcom\s+e\-?mail\b", " ", text)

    if re.search(r"\bcom\s+(?:socio|socios|decisor|decisores)\b", text):
        tem_socio_admin = True
        summary.append("Com sócio")
        text = re.sub(r"\bcom\s+(?:socio|socios|decisor|decisores)\b", " ", text)

    if re.search(r"\bmatriz(es)?\b", text):
        matriz_filial = "1"
        summary.append("Matriz")
        text = re.sub(r"\bmatriz(es)?\b", " ", text)
    elif re.search(r"\bfilia(l|is)\b", text):
        matriz_filial = "2"
        summary.append("Filial")
        text = re.sub(r"\bfilia(l|is)\b", " ", text)

    # 5. Porte
    if re.search(r"\b(microempresa|microempresas|micro|me)\b", text):
        porte = "01"
        summary.append("Microempresa")
        text = re.sub(r"\b(microempresa|microempresas|micro|me)\b", " ", text)
    elif re.search(r"\b(epp|pequena|pequenas|pequeno\s+porte)\b", text):
        porte = "03"
        summary.append("Pequena")
        text = re.sub(r"\b(epp|pequena|pequenas|pequeno\s+porte)\b", " ", text)
    elif re.search(r"\b(media\+|medias|media|grande|grandes|medio\s+porte|grande\s+porte)\b", text):
        porte = "05"
        summary.append("Média / Grande")
        text = re.sub(r"\b(media\+|medias|media|grande|grandes|medio\s+porte|grande\s+porte)\b", " ", text)

    # 6. Regiões
    for reg_name, (reg_label, reg_ufs) in REGIONS.items():
        pat = rf"\b(?:(?:em|no|na|do|da|regiao)\s+)?{re.escape(reg_name)}\b"
        if re.search(pat, text):
            for u in reg_ufs:
                if u not in ufs:
                    ufs.append(u)
            summary.append(f"Região {reg_label}")
            text = re.sub(pat, " ", text)

    rows_mun = get_municipios() if get_municipios is not None else []
    mun_by_norm: dict[str, list[dict[str, Any]]] = {}
    for r in rows_mun:
        mun_by_norm.setdefault(r["norm"], []).append(r)

    def _add_city(city: dict[str, Any]) -> None:
        if not any(m["codigo"] == city["codigo"] for m in municipios):
            municipios.append({"codigo": city["codigo"], "nome": city["nome"], "uf": city["uf"]})
            summary.append(f"{city['nome'].title()} ({city['uf']})")
        if city["uf"] not in ufs:
            ufs.append(city["uf"])

    # 7. Cidade explícita ("cidade de são paulo", "são paulo capital")
    if mun_by_norm:
        for pat in (
            r"\b(?:na\s+|em\s+|da\s+|de\s+)?cidade\s+(?:de|do|da)\s+([a-z]+(?:\s+[a-z]+){0,2})\b",
            r"\b([a-z]+(?:\s+[a-z]+){0,2})\s+capital\b",
        ):
            m_exp = re.search(pat, text)
            if m_exp:
                words = m_exp.group(1).strip().split()
                for n_words in range(len(words), 0, -1):
                    sub = " ".join(words[:n_words])
                    if sub in mun_by_norm:
                        _add_city(mun_by_norm[sub][0])
                        text = text[: m_exp.start()] + " " + text[m_exp.end() :]
                        break

    # 8. Estados por nome completo
    for state_name in sorted(STATE_NAMES.keys(), key=len, reverse=True):
        pat = rf"\b(?:(?:em|no|na|de|do|da)\s+)?{re.escape(state_name)}\b"
        if re.search(pat, text):
            uf_code = STATE_NAMES[state_name]
            if uf_code not in ufs:
                ufs.append(uf_code)
                summary.append(uf_code)
            text = re.sub(pat, " ", text)

    # 9. Siglas de UF (ex.: "sp", "sp e mg", "em pr")
    tokens_tmp = text.split()
    kept_after_uf: list[str] = []
    for i, tok in enumerate(tokens_tmp):
        up = tok.upper()
        # Evita confundir "me" / "al" / "se" / "pe" isolados sem contexto de UF
        if up in VALID_UFS and len(tok) == 2 and tok not in ("me", "se", "al", "pe", "pa", "ma", "pi", "to"):
            if up not in ufs:
                ufs.append(up)
                summary.append(up)
            continue
        if up in VALID_UFS and len(tok) == 2 and i > 0 and tokens_tmp[i - 1] in ("em", "no", "na", "de", "do", "da", "e"):
            if up not in ufs:
                ufs.append(up)
                summary.append(up)
            continue
        kept_after_uf.append(tok)
    text = " ".join(kept_after_uf)

    # 10. Múltiplas cidades (com ou sem preposição, ex.: "campinas e sorocaba", "em salvador")
    if mun_by_norm:
        tokens = text.split()
        used = [False] * len(tokens)
        i = 0
        while i < len(tokens):
            matched = False
            for n_words in (3, 2, 1):
                if i + n_words > len(tokens):
                    continue
                sub = " ".join(tokens[i : i + n_words])
                if sub in _STOPWORDS or sub in _TERM_TO_SECTOR or len(sub) < 4:
                    continue
                cands = mun_by_norm.get(sub)
                if cands:
                    # Prioriza cidade na UF já detectada, ou cidade única/capital
                    chosen = None
                    if ufs:
                        in_uf = [c for c in cands if c["uf"] in ufs]
                        if in_uf:
                            chosen = in_uf[0]
                    if chosen is None:
                        chosen = cands[0]
                    _add_city(chosen)
                    for k in range(i, i + n_words):
                        used[k] = True
                    i += n_words
                    matched = True
                    break
            if not matched:
                i += 1
        text = " ".join(t for idx, t in enumerate(tokens) if not used[idx])

    # 11. Setores (frases compostas primeiro, depois palavras + tolerância a typo)
    text = re.sub(r"\s+", " ", text).strip()
    for term in sorted(_ALL_SECTOR_TERMS, key=len, reverse=True):
        if " " in term and re.search(rf"\b{re.escape(term)}\b", text):
            slug = _TERM_TO_SECTOR[term]
            if slug not in setores:
                setores.append(slug)
                summary.insert(0, SECTOR_LABELS.get(slug, slug))
            text = re.sub(rf"\b{re.escape(term)}\b", " ", text)

    # Nichos do banco (se fornecidos)
    nicho_map: dict[str, tuple[str, str]] = {}
    if get_nichos is not None:
        for n in get_nichos():
            nn = _norm(n.get("nome") or "")
            if nn and len(nn) >= 4:
                nicho_map[nn] = (n["slug"], n["nome"])

    remaining_tokens: list[str] = []
    for tok in text.split():
        if tok in _STOPWORDS:
            continue
        if tok in _TERM_TO_SECTOR:
            slug = _TERM_TO_SECTOR[tok]
            if slug not in setores:
                setores.append(slug)
                summary.insert(0, SECTOR_LABELS.get(slug, slug))
            continue
        if tok in nicho_map:
            slug, label = nicho_map[tok]
            if slug not in nichos:
                nichos.append(slug)
                summary.insert(0, label)
            continue
        if len(tok) >= 5:
            close = difflib.get_close_matches(tok, _ALL_SECTOR_TERMS, n=1, cutoff=0.78)
            if close:
                slug = _TERM_TO_SECTOR[close[0]]
                if slug not in setores:
                    setores.append(slug)
                    summary.insert(0, SECTOR_LABELS.get(slug, slug))
                continue
        remaining_tokens.append(tok)

    q_restante = " ".join(remaining_tokens).strip()
    understood = bool(
        setores
        or nichos
        or ufs
        or municipios
        or porte
        or idade_min
        or idade_max
        or capital_min
        or capital_max
        or matriz_filial
        or tem_telefone
        or tem_email
        or tem_socio_admin
        or ddd
    )

    return {
        "understood": understood,
        "setores": setores,
        "nicho": nichos,
        "ufs": ufs,
        "municipios": municipios,
        "porte": porte,
        "idade_min": idade_min,
        "idade_max": idade_max,
        "capital_min": capital_min,
        "capital_max": capital_max,
        "matriz_filial": matriz_filial,
        "tem_telefone": tem_telefone,
        "tem_email": tem_email,
        "tem_socio_admin": tem_socio_admin,
        "ddd": ddd,
        "q_restante": q_restante,
        "summary": summary,
    }
