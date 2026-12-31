// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title QuantumCheck
/// @notice X Layer's two post-quantum signature verifiers. Anything but the exact word 1 is a "no": a missing verifier,
///         a revert, a short answer or any other value never counts as a valid signature.
library QuantumCheck {
    address internal constant ML_DSA_65 = 0x786C617965720000000000000000000000000100;
    address internal constant SLH_DSA_128S = 0x786C617965720000000000000000000000000101;
    uint256 internal constant ML_DSA_PK = 1952;
    uint256 internal constant ML_DSA_SIG = 3309;
    uint256 internal constant SLH_DSA_SIG = 7856;

    /// @dev Input: public key, signature, message.
    function mlDsa(bytes calldata pk, bytes calldata sig, bytes32 digest) internal view returns (bool) {
        if (pk.length != ML_DSA_PK || sig.length != ML_DSA_SIG) return false;
        return _yes(ML_DSA_65, abi.encodePacked(pk, sig, digest));
    }

    /// @dev Input: public key (32 bytes), message, signature.
    function slhDsa(bytes32 pk, bytes calldata sig, bytes32 digest) internal view returns (bool) {
        if (sig.length != SLH_DSA_SIG) return false;
        return _yes(SLH_DSA_128S, abi.encodePacked(pk, digest, sig));
    }

    function _yes(address verifier, bytes memory input) private view returns (bool) {
        (bool ok, bytes memory out) = verifier.staticcall(input);
        return ok && out.length == 32 && abi.decode(out, (uint256)) == 1;
    }
}

/// @title LatchQuantumSafe
/// @notice Holds OKB and tokens, and can own Latch vaults. Nothing leaves without two signatures on the exact same
///         actions: the owner wallet's, and one from an ML-DSA-65 key that a quantum computer is not expected to forge.
///         A separate SLH-DSA backup key, together with either of the other two, can replace all three.
///         So any one key can be lost or stolen without losing the money, and no single key can move it.
/// @dev No admin, no upgrade, no pause, no fee. Anyone may submit signed actions; the signatures carry the authority, so a
///      wallet whose gas is being stolen can still act. Losing any two of the three keys is final.
contract LatchQuantumSafe {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    bytes32 private constant ACT = keccak256("Latch Quantum: act");
    bytes32 private constant RECOVER = keccak256("Latch Quantum: recover");
    bytes4 private constant ERC1271_OK = 0x1626ba7e;
    /// @dev Half the curve order: only the lower of the two equivalent ECDSA signatures is accepted.
    uint256 private constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    address public immutable factory;
    address public owner;
    /// @notice keccak256 of the 1952-byte ML-DSA-65 public key.
    bytes32 public keyHash;
    /// @notice The 32-byte SLH-DSA-SHA2-128s public key.
    bytes32 public backupKey;
    /// @notice Goes up by one with every accepted instruction, so none can be used twice.
    uint256 public nonce;

    event Received(address indexed from, uint256 amount);
    event Acted(uint256 indexed nonce, bytes32 digest, uint256 calls);
    event KeysReplaced(address indexed owner, bytes32 keyHash, bytes32 backupKey, bool byBackup);

    error Expired();
    error WrongKey();
    error BadQuantumSignature();
    error BadBackupSignature();
    error BadWalletSignature();
    error CallFailed(uint256 index, bytes reason);
    error NothingToDo();
    error OnlySafe();
    error OnlyFactory();
    error AlreadyStarted();
    error BadKeys();

    constructor() {
        factory = msg.sender;
        keyHash = bytes32(uint256(1)); // the template itself can never be started
    }

    /// @dev Called once by the factory, in the transaction that creates the safe.
    function start(address owner_, bytes32 keyHash_, bytes32 backupKey_) external {
        if (msg.sender != factory) revert OnlyFactory();
        if (keyHash != 0) revert AlreadyStarted();
        _setKeys(owner_, keyHash_, backupKey_, false);
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    /// @notice Do these calls, in order, all or nothing.
    /// @param key       the ML-DSA-65 public key behind keyHash
    /// @param quantumSig its signature of actDigest(calls, deadline)
    /// @param walletSig the owner wallet's personal_sign of the same digest
    function act(
        Call[] calldata calls,
        uint256 deadline,
        bytes calldata key,
        bytes calldata quantumSig,
        bytes calldata walletSig
    ) external {
        if (block.timestamp > deadline) revert Expired();
        if (calls.length == 0) revert NothingToDo();
        if (keccak256(key) != keyHash) revert WrongKey();
        bytes32 digest = actDigest(calls, deadline);
        if (!QuantumCheck.mlDsa(key, quantumSig, digest)) revert BadQuantumSignature();
        if (!_walletSigned(digest, walletSig)) revert BadWalletSignature();
        uint256 used = nonce++;
        emit Acted(used, digest, calls.length);
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory reason) = calls[i].to.call{value: calls[i].value}(calls[i].data);
            if (!ok) revert CallFailed(i, reason);
        }
    }

    /// @notice Replace the wallet and both keys. Only through act(), so only with both signatures.
    function replaceKeys(address owner_, bytes32 keyHash_, bytes32 backupKey_) external {
        if (msg.sender != address(this)) revert OnlySafe();
        _setKeys(owner_, keyHash_, backupKey_, false);
    }

    /// @notice Replace the wallet and both keys after losing the wallet or the quantum key: the backup key signs, and so does
    ///         the one that is left. Both sign recoverDigest(...).
    /// @param key       the ML-DSA-65 public key when that is the one left; empty when it is the wallet
    /// @param secondSig its signature, or the owner wallet's personal_sign
    function recover(
        address owner_,
        bytes32 keyHash_,
        bytes32 backupKey_,
        uint256 deadline,
        bytes calldata backupSig,
        bytes calldata key,
        bytes calldata secondSig
    ) external {
        if (block.timestamp > deadline) revert Expired();
        bytes32 digest = recoverDigest(owner_, keyHash_, backupKey_, deadline);
        if (!QuantumCheck.slhDsa(backupKey, backupSig, digest)) revert BadBackupSignature();
        if (key.length == 0) {
            if (!_walletSigned(digest, secondSig)) revert BadWalletSignature();
        } else {
            if (keccak256(key) != keyHash) revert WrongKey();
            if (!QuantumCheck.mlDsa(key, secondSig, digest)) revert BadQuantumSignature();
        }
        nonce++;
        _setKeys(owner_, keyHash_, backupKey_, true);
    }

    function actDigest(Call[] calldata calls, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(ACT, block.chainid, address(this), nonce, deadline, keccak256(abi.encode(calls))));
    }

    function recoverDigest(address owner_, bytes32 keyHash_, bytes32 backupKey_, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(RECOVER, block.chainid, address(this), nonce, deadline, owner_, keyHash_, backupKey_)
        );
    }

    function _setKeys(address owner_, bytes32 keyHash_, bytes32 backupKey_, bool byBackup) private {
        if (owner_ == address(0) || owner_ == address(this) || keyHash_ == 0 || backupKey_ == 0) revert BadKeys();
        owner = owner_;
        keyHash = keyHash_;
        backupKey = backupKey_;
        emit KeysReplaced(owner_, keyHash_, backupKey_, byBackup);
    }

    /// @dev A plain wallet's personal_sign, or ERC-1271 when the owner is (or has become) a smart account.
    function _walletSigned(bytes32 digest, bytes calldata sig) private view returns (bool) {
        bytes32 signed = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        if (sig.length == 65) {
            uint8 v = uint8(sig[64]);
            bytes32 s = bytes32(sig[32:64]);
            if (uint256(s) <= HALF_N && ecrecover(signed, v, bytes32(sig[0:32]), s) == owner) return true;
        }
        if (owner.code.length == 0) return false;
        (bool ok, bytes memory out) = owner.staticcall(abi.encodeWithSelector(ERC1271_OK, signed, sig));
        return ok && out.length == 32 && abi.decode(out, (bytes32)) == bytes32(ERC1271_OK);
    }
}

/// @title LatchQuantumFactory
/// @notice Creates safes at an address that depends only on the wallet, both keys and a number, so it is known in advance.
///         Both keys must sign first: a safe can never be made with a key that does not work.
contract LatchQuantumFactory {
    bytes32 private constant CREATE = keccak256("Latch Quantum: create");
    address public immutable template;
    address[] public safes;
    mapping(address => bool) public isSafe;
    mapping(address => address[]) private _safesOf;

    event SafeCreated(address indexed safe, address indexed owner, bytes32 keyHash, bytes32 backupKey);

    error BadQuantumSignature();
    error BadBackupSignature();
    error CloneFailed();

    constructor() {
        template = address(new LatchQuantumSafe());
    }

    /// @param quantumSig ML-DSA-65 signature of createDigest(owner, keccak256(key), backupKey, salt)
    /// @param backupSig  SLH-DSA-SHA2-128s signature of the same digest
    function createSafe(
        address owner,
        bytes calldata key,
        bytes32 backupKey,
        uint256 salt,
        bytes calldata quantumSig,
        bytes calldata backupSig
    ) external returns (address safe) {
        bytes32 keyHash = keccak256(key);
        bytes32 digest = createDigest(owner, keyHash, backupKey, salt);
        if (!QuantumCheck.mlDsa(key, quantumSig, digest)) revert BadQuantumSignature();
        if (!QuantumCheck.slhDsa(backupKey, backupSig, digest)) revert BadBackupSignature();
        bytes memory code = _cloneCode();
        bytes32 s = _salt(owner, keyHash, backupKey, salt);
        assembly ("memory-safe") {
            safe := create2(0, add(code, 32), mload(code), s)
        }
        if (safe == address(0)) revert CloneFailed();
        safes.push(safe);
        isSafe[safe] = true;
        if (msg.sender == owner) _safesOf[owner].push(safe); // or a stranger could list a safe whose keys they hold
        LatchQuantumSafe(payable(safe)).start(owner, keyHash, backupKey);
        emit SafeCreated(safe, owner, keyHash, backupKey);
    }

    function createDigest(address owner, bytes32 keyHash, bytes32 backupKey, uint256 salt)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(CREATE, block.chainid, address(this), owner, keyHash, backupKey, salt));
    }

    function addressOf(address owner, bytes32 keyHash, bytes32 backupKey, uint256 salt)
        external
        view
        returns (address)
    {
        bytes32 h = keccak256(
            abi.encodePacked(bytes1(0xff), address(this), _salt(owner, keyHash, backupKey, salt), keccak256(_cloneCode()))
        );
        return address(uint160(uint256(h)));
    }

    /// @notice Safes this wallet created for itself. A safe whose wallet was replaced later stays under its first wallet.
    function safesOf(address owner) external view returns (address[] memory) {
        return _safesOf[owner];
    }

    function safeCount() external view returns (uint256) {
        return safes.length;
    }

    function _salt(address owner, bytes32 keyHash, bytes32 backupKey, uint256 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(owner, keyHash, backupKey, salt));
    }

    /// @dev ERC-1167 minimal proxy to the template.
    function _cloneCode() private view returns (bytes memory) {
        return abi.encodePacked(
            hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", template, hex"5af43d82803e903d91602b57fd5bf3"
        );
    }
}

/// @title LatchQuantumChallenge
/// @notice Records tries at opening one safe. It has no power over the safe: it passes a try on, exactly as anyone could
///         do directly, and writes down that the safe said no. If a try ever succeeds, the safe acts and that is recorded.
contract LatchQuantumChallenge {
    LatchQuantumSafe public immutable safe;
    uint256 public tries;
    uint256 public opened;
    uint256 public people;
    mapping(address => uint256) public triesBy;
    /// @notice The number of a person's first refused try that was signed with the safe's wallet key; 0 if none. contracts/LatchQuantumBadge.sol uses it.
    mapping(address => uint256) public firstRefused;

    event Tried(uint256 indexed number, address indexed by, bool opened, bytes4 reason);

    error TooLittleGas();
    error NotARefusal(bytes reason);

    constructor(LatchQuantumSafe safe_) {
        safe = safe_;
    }

    function tryToOpen(
        LatchQuantumSafe.Call[] calldata calls,
        uint256 deadline,
        bytes calldata key,
        bytes calldata quantumSig,
        bytes calldata walletSig
    ) external returns (bool ok) {
        bytes4 reason;
        try safe.act(calls, deadline, key, quantumSig, walletSig) {
            ok = true;
            opened++;
        } catch (bytes memory why) {
            // an empty reason is what running out of gas looks like: that is not the safe's answer
            if (why.length < 4) revert TooLittleGas();
            reason = bytes4(why);
            // both signatures were good and a call inside failed: undo the try, so it can be sent again
            if (reason == LatchQuantumSafe.CallFailed.selector) revert NotARefusal(why);
        }
        if (triesBy[msg.sender]++ == 0) people++;
        uint256 number = ++tries;
        if (!ok && firstRefused[msg.sender] == 0 && calls.length != 0 && _hadKey(safe.actDigest(calls, deadline), walletSig)) {
            firstRefused[msg.sender] = number;
        }
        emit Tried(number, msg.sender, ok, reason);
    }

    /// @dev Whether the try was signed with the safe's wallet key. A refused act() changes nothing, so its digest still holds.
    function _hadKey(bytes32 digest, bytes calldata sig) private view returns (bool) {
        if (sig.length != 65) return false;
        bytes32 signed = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        return ecrecover(signed, uint8(sig[64]), bytes32(sig[0:32]), bytes32(sig[32:64])) == safe.owner();
    }
}
