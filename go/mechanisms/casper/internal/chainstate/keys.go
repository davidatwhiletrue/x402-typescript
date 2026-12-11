package chainstate

import (
	"encoding/base64"
	"encoding/hex"
	"math/big"

	"github.com/make-software/casper-go-sdk/v2/types/clvalue"
	"golang.org/x/crypto/blake2b"
)

// CEP18BalanceKey is the balances dictionary key: base64 of the serialized
// 33-byte Key (variant tag plus 32-byte hash).
func CEP18BalanceKey(owner [33]byte) string {
	return base64.StdEncoding.EncodeToString(owner[:])
}

// CEP18AllowanceKey is the allowances dictionary key:
// hex(blake2b256(owner Key bytes || spender Key bytes)).
func CEP18AllowanceKey(owner, spender [33]byte) string {
	input := make([]byte, 0, 66)
	input = append(input, owner[:]...)
	input = append(input, spender[:]...)
	sum := blake2b.Sum256(input)
	allowanceKey := hex.EncodeToString(sum[:])
	return allowanceKey
}

// Permit2NonceKey is the Permit2 used_nonces dictionary key:
// hex(blake2b256(owner Key bytes || U256 bytesrepr(nonce))).
func Permit2NonceKey(owner [33]byte, nonce *big.Int) string {
	input := make([]byte, 0, 66)
	input = append(input, owner[:]...)
	input = append(input, clvalue.NewCLUInt256(nonce).Bytes()...)
	sum := blake2b.Sum256(input)
	return hex.EncodeToString(sum[:])
}
