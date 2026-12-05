"""Regenerates the C2PA test fixtures in this folder (needs c2pa-python, cryptography, opencv-python, numpy).

Run from this folder: python make_fixtures.py
"""
import datetime, json, sys, io
import numpy as np, cv2, c2pa
from cryptography import x509
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

now = datetime.datetime.now(datetime.timezone.utc)
ca_key = ec.generate_private_key(ec.SECP256R1())
ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Test Root CA"), x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Test")])
ca = (x509.CertificateBuilder().subject_name(ca_name).issuer_name(ca_name).public_key(ca_key.public_key())
      .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=365))
      .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
      .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()), critical=False)
      .add_extension(x509.KeyUsage(digital_signature=True, key_cert_sign=True, crl_sign=True, content_commitment=False, key_encipherment=False, data_encipherment=False, key_agreement=False, encipher_only=False, decipher_only=False), critical=True)
      .sign(ca_key, hashes.SHA256()))
key = ec.generate_private_key(ec.SECP256R1())
leaf = (x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Test Signer"), x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Test")]))
      .issuer_name(ca_name).public_key(key.public_key()).serial_number(x509.random_serial_number())
      .not_valid_before(now - datetime.timedelta(hours=1)).not_valid_after(now + datetime.timedelta(days=30))
      .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
      .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
      .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
      .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=False, data_encipherment=False, key_agreement=False, key_cert_sign=False, crl_sign=False, encipher_only=False, decipher_only=False), critical=True)
      .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.EMAIL_PROTECTION]), critical=False)
      .sign(ca_key, hashes.SHA256()))
certs = leaf.public_bytes(serialization.Encoding.PEM) + ca.public_bytes(serialization.Encoding.PEM)
open("ca.pem","wb").write(ca.public_bytes(serialization.Encoding.PEM))
pkey = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())

g = np.linspace(0, 255, 96, dtype=np.uint8)
img = np.dstack([np.tile(g, (96, 1)), np.tile(g[:, None], (1, 96)), np.full((96, 96), 128, np.uint8)])
ok, enc = cv2.imencode('.jpg', img); open('plain.jpg', 'wb').write(enc.tobytes())

info = c2pa.C2paSignerInfo(c2pa.C2paSigningAlg.ES256, certs, pkey, None)
signer = c2pa.Signer.from_info(info)
for name, dst in [('ai', 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia'), ('camera', 'http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture')]:
    manifest = {"claim_generator_info": [{"name": "TestGen", "version": "1.0"}], "title": f"{name}.jpg",
                "assertions": [{"label": "c2pa.actions", "data": {"actions": [{"action": "c2pa.created", "digitalSourceType": dst}]}}]}
    b = c2pa.Builder(manifest)
    with open('plain.jpg', 'rb') as src, open(f'{name}.jpg', 'w+b') as out:
        b.sign(signer, 'image/jpeg', src, out)
    print('signed', name)
# tampered copy: flip bytes in scan data near the end
d = bytearray(open('ai.jpg', 'rb').read()); d[-200] ^= 0xFF; open('tampered.jpg', 'wb').write(d)
