// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchQuantumChallenge} from "./LatchQuantum.sol";

/// @title LatchQuantumBadge
/// @notice A badge for people who tried to open the challenge's safe with its published wallet key and were refused.
///         One each, free, numbered by their first refused try with that key, and bound to the wallet that tried: it can never be sent,
///         sold or approved (ERC-721 with ERC-5192). The picture and its words are made by this contract.
/// @dev Reads the challenge and nothing else. It has no owner and no power over the challenge, the safe or the prize.
contract LatchQuantumBadge {
    string public constant name = "Latch Quantum Challenge";
    string public constant symbol = "LATCHQ";

    LatchQuantumChallenge public immutable challenge;
    /// @notice The fingerprint of the safe's quantum key when this contract was made, drawn on every badge.
    bytes32 public immutable fingerprint;
    uint256 public claimed;
    mapping(uint256 => address) private _ownerOf;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Locked(uint256 tokenId);

    error NoRefusedTry();
    error AlreadyClaimed();
    error NoSuchBadge();
    error CannotBeMoved();

    constructor(LatchQuantumChallenge challenge_) {
        challenge = challenge_;
        fingerprint = challenge_.safe().keyHash();
    }

    /// @notice Get your badge. Its number is that of your first refused try with the published key.
    function claim() external returns (uint256 number) {
        number = challenge.firstRefused(msg.sender);
        if (number == 0) revert NoRefusedTry();
        if (_ownerOf[number] != address(0)) revert AlreadyClaimed();
        _ownerOf[number] = msg.sender;
        claimed++;
        emit Transfer(address(0), msg.sender, number);
        emit Locked(number);
    }

    function ownerOf(uint256 number) public view returns (address who) {
        who = _ownerOf[number];
        if (who == address(0)) revert NoSuchBadge();
    }

    function balanceOf(address who) external view returns (uint256) {
        if (who == address(0)) revert NoSuchBadge();
        return _ownerOf[challenge.firstRefused(who)] == who ? 1 : 0;
    }

    /// @notice ERC-5192: every badge is bound to its wallet for good.
    function locked(uint256 number) external view returns (bool) {
        ownerOf(number);
        return true;
    }

    function getApproved(uint256 number) external view returns (address) {
        ownerOf(number);
        return address(0);
    }

    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    function approve(address, uint256) external pure {
        revert CannotBeMoved();
    }

    function setApprovalForAll(address, bool) external pure {
        revert CannotBeMoved();
    }

    function transferFrom(address, address, uint256) external pure {
        revert CannotBeMoved();
    }

    function safeTransferFrom(address, address, uint256) external pure {
        revert CannotBeMoved();
    }

    function safeTransferFrom(address, address, uint256, bytes calldata) external pure {
        revert CannotBeMoved();
    }

    /// @dev ERC-165, ERC-721, ERC-721 Metadata, ERC-5192.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x80ac58cd || id == 0x5b5e139f || id == 0xb45a3c0e;
    }

    function tokenURI(uint256 number) external view returns (string memory) {
        bytes memory json = abi.encodePacked(
            '{"name":"Latch Quantum Challenge #',
            _text(number),
            '","description":"This wallet had the published key of a safe on X Layer and tried to open it. The safe said no. A badge from the Latch Quantum challenge, bound to the wallet that tried.","image":"data:image/svg+xml;base64,',
            _base64(bytes(image(number))),
            '","attributes":[{"trait_type":"Try","value":',
            _text(number),
            '},{"trait_type":"Answer","value":"Refused"}]}'
        );
        return string.concat("data:application/json;base64,", _base64(json));
    }

    /// @notice The picture, as SVG. The 256 squares are the fingerprint of the safe's quantum key. The red ones come from
    ///         the badge's own wallet, so each person's pattern is different.
    function image(uint256 number) public view returns (string memory) {
        address who = ownerOf(number);
        (bytes memory on, bytes memory off, bytes memory diff) = _squares(keccak256(abi.encodePacked(who)));
        return string(
            abi.encodePacked(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" font-family="IBM Plex Sans,Segoe UI,Arial,sans-serif">'
                '<rect width="600" height="600" fill="#0c1714"/><rect x="14" y="14" width="572" height="572" rx="18" fill="none" stroke="#e3b04b" stroke-width="2"/>'
                '<text x="44" y="76" fill="#e9f1ec" font-size="33" font-weight="700">I had the key.</text>'
                '<text x="44" y="116" fill="#e3b04b" font-size="33" font-weight="700">The safe still said no.</text>'
                '<svg x="124" y="146" width="352" height="352" viewBox="0 0 160 160"><path fill="#e3b04b" d="',
                on,
                '"/><path fill="#1d332d" d="',
                off,
                '"/><path fill="#ff7a66" d="',
                diff,
                '"/></svg><text x="44" y="551" fill="#e9f1ec" font-size="30" font-weight="700">Try #',
                _text(number),
                '</text><text x="556" y="551" text-anchor="end" fill="#93a89f" font-size="19">Latch Quantum on X Layer</text></svg>'
            )
        );
    }

    /// @dev One square per bit of the fingerprint: gold for 1, dark for 0, red where `other` has a different bit and a
    ///      second hash agrees, which is about one square in four.
    function _squares(bytes32 other) private view returns (bytes memory on, bytes memory off, bytes memory diff) {
        uint256 own = uint256(fingerprint);
        uint256 red = (own ^ uint256(other)) & uint256(keccak256(abi.encodePacked(other)));
        for (uint256 i; i < 256; ++i) {
            bytes memory square = abi.encodePacked("M", _text((i % 16) * 10 + 1), " ", _text((i / 16) * 10 + 1), "h8v8h-8z");
            uint256 bit = 255 - i;
            if ((red >> bit) & 1 == 1) diff = abi.encodePacked(diff, square);
            else if ((own >> bit) & 1 == 1) on = abi.encodePacked(on, square);
            else off = abi.encodePacked(off, square);
        }
    }

    function _text(uint256 n) private pure returns (string memory) {
        if (n == 0) return "0";
        uint256 length;
        for (uint256 m = n; m != 0; m /= 10) ++length;
        bytes memory out = new bytes(length);
        for (; n != 0; n /= 10) out[--length] = bytes1(uint8(48 + n % 10));
        return string(out);
    }

    function _base64(bytes memory data) private pure returns (string memory) {
        bytes memory table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        bytes memory out = new bytes(4 * ((data.length + 2) / 3));
        uint256 j;
        for (uint256 i; i < data.length; i += 3) {
            uint256 left = data.length - i;
            uint256 v = uint256(uint8(data[i])) << 16;
            if (left > 1) v |= uint256(uint8(data[i + 1])) << 8;
            if (left > 2) v |= uint256(uint8(data[i + 2]));
            out[j++] = table[v >> 18];
            out[j++] = table[(v >> 12) & 63];
            out[j++] = left > 1 ? table[(v >> 6) & 63] : bytes1("=");
            out[j++] = left > 2 ? table[v & 63] : bytes1("=");
        }
        return string(out);
    }
}
