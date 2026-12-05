# test/make_locked_pdf.py
# Gera um PDF pequeno protegido por senha (Standard Security Handler, R2, RC4 40 bits) para o e2e_robust.py.
# Uso: python test/make_locked_pdf.py saida.pdf senha
import hashlib, sys

PAD = bytes.fromhex('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A')

def rc4(key, data):
    S = list(range(256)); j = 0
    for i in range(256):
        j = (j + S[i] + key[i % len(key)]) % 256; S[i], S[j] = S[j], S[i]
    i = j = 0; out = bytearray()
    for b in data:
        i = (i + 1) % 256; j = (j + S[i]) % 256; S[i], S[j] = S[j], S[i]
        out.append(b ^ S[(S[i] + S[j]) % 256])
    return bytes(out)

def padpw(pw): return (pw.encode('latin-1') + PAD)[:32]

user, owner = sys.argv[2], 'dono'
P = -44  # permissões
ID = b'0123456789abcdef'
O = rc4(hashlib.md5(padpw(owner)).digest()[:5], padpw(user))
key = hashlib.md5(padpw(user) + O + P.to_bytes(4, 'little', signed=True) + ID).digest()[:5]
U = rc4(key, PAD)

def objkey(n): return hashlib.md5(key + n.to_bytes(3, 'little') + b'\0\0').digest()[:10]

text = b'BT /F1 18 Tf 72 700 Td (This document is protected by a password.) Tj ET\nBT /F1 18 Tf 72 670 Td (The narrator should read this sentence aloud.) Tj ET'
stream = rc4(objkey(4), text)
objs = [
    b'<< /Type /Catalog /Pages 2 0 R >>',
    b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    b'<< /Length ' + str(len(stream)).encode() + b' >>\nstream\n' + stream + b'\nendstream',
    b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    b'<< /Filter /Standard /V 1 /R 2 /O <' + O.hex().encode() + b'> /U <' + U.hex().encode() + b'> /P ' + str(P).encode() + b' >>',
]
out = bytearray(b'%PDF-1.4\n'); offs = []
for i, o in enumerate(objs, 1):
    offs.append(len(out)); out += f'{i} 0 obj\n'.encode() + o + b'\nendobj\n'
x = len(out)
out += f'xref\n0 {len(objs)+1}\n0000000000 65535 f \n'.encode()
for o in offs: out += f'{o:010d} 00000 n \n'.encode()
out += (f'trailer\n<< /Size {len(objs)+1} /Root 1 0 R /Encrypt 6 0 R /ID [<{ID.hex()}> <{ID.hex()}>] >>\nstartxref\n{x}\n%%EOF\n').encode()
open(sys.argv[1], 'wb').write(out)
print('ok', sys.argv[1])
